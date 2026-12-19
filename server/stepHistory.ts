import { maskSecrets } from '../src/lib/mask.ts'
import { guessStep, pretty, type OipCall, type OipJob, type OipRun, type OipStep } from '../src/lib/oip.ts'

/**
 * Reads OIP step history from Elasticsearch (STEP_HISTORY_URL, e.g. the staging domain; it is inside
 * the AWS network, so it answers only where the VPN is on). Only searches are sent, never writes.
 * Everything handed out is masked: the logs hold passwords, tokens and Authorization headers in clear.
 */

export class StepHistoryUnavailable extends Error {
  constructor(message: string, readonly code: 'not-configured' | 'unreachable' | 'failed') { super(message) }
}

/** Longest request / response text sent to the browser; longer ones are cut (and say so). */
const MAX_TEXT = 20000
const cut = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}\n… (cut: ${s.length} characters in all)` : s)
const clean = (v: unknown) => cut(maskSecrets(typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v)))

type Bucket = { key: number; doc_count: number; [agg: string]: unknown }
type Terms = { buckets: Bucket[] }
const statusCounts = (b: Bucket) => {
  const st = (b.st as Terms | undefined)?.buckets ?? []
  const ok = st.find((x) => String(x.key) === 'SUCCESS')?.doc_count ?? 0
  return { calls: b.doc_count, ok, failed: b.doc_count - ok }
}
const num = (b: Bucket, k: string) => Number((b[k] as { value?: number } | undefined)?.value ?? 0)

/** Calls fetched per step of a run (the panel and the fill only need the first few). */
export const RUN_CALLS = 50

export class StepHistory {
  constructor(private readonly base = process.env.STEP_HISTORY_URL?.trim().replace(/\/+$/, ''), private readonly index = process.env.STEP_HISTORY_INDEX?.trim() || 'step_history') {}

  private async search(body: unknown): Promise<Record<string, unknown>> {
    if (!this.base) throw new StepHistoryUnavailable('Step history is not set up on this server (STEP_HISTORY_URL). It is only reachable on the VPN, so run the tool on your laptop with the VPN on.', 'not-configured')
    let res: Response
    try {
      res = await fetch(`${this.base}/${this.index}/_search`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) })
    } catch {
      throw new StepHistoryUnavailable('Step history could not be reached. It is only reachable on the VPN: turn the VPN on and use the tool from your laptop (npm run dev).', 'unreachable')
    }
    if (!res.ok) throw new StepHistoryUnavailable(`Step history answered with an error (${res.status}).`, 'failed')
    return (await res.json()) as Record<string, unknown>
  }

  /** A job's steps and runs in the last `days` days, newest run first. */
  async job(jobId: number, days: number): Promise<OipJob> {
    const to = Date.now()
    const from = to - days * 86400000
    const st = { terms: { field: 'stepHistoryStatus.keyword', size: 5 } }
    const r = await this.search({
      size: 0,
      query: { bool: { filter: [{ term: { jobId } }, { range: { lastUpdateDate: { gte: from, lte: to } } }] } },
      aggs: {
        clients: { terms: { field: 'clientId', size: 5 } },
        steps: {
          terms: { field: 'stepId', size: 50 },
          aggs: {
            st,
            runs: { cardinality: { field: 'jobRunId' } },
            good: { filter: { term: { 'stepHistoryStatus.keyword': 'SUCCESS' } }, aggs: { hit: { top_hits: { size: 1, sort: [{ lastUpdateDate: { order: 'desc' } }], _source: ['request', 'response'] } } } },
            any: { top_hits: { size: 1, sort: [{ lastUpdateDate: { order: 'desc' } }], _source: ['request', 'response'] } },
          },
        },
        runs: {
          terms: { field: 'jobRunId', size: 60, order: { last: 'desc' } },
          aggs: { first: { min: { field: 'creationDate' } }, last: { max: { field: 'lastUpdateDate' } }, st, steps: { terms: { field: 'stepId', size: 50 }, aggs: { st, first: { min: { field: 'creationDate' } } } } },
        },
      },
    })
    const aggs = r.aggregations as Record<string, Terms>
    const runs: OipRun[] = aggs.runs!.buckets.map((b) => {
      const steps = ((b.steps as Terms).buckets).map((s) => ({ stepId: Number(s.key), first: num(s, 'first'), ...statusCounts(s) })).sort((a, b2) => a.first - b2.first)
      return { runId: Number(b.key), start: num(b, 'first'), end: num(b, 'last'), ...statusCounts(b), steps: steps.map(({ first: _f, ...s }) => s) }
    })
    // Where each step sits in a run, on average over the runs it took part in.
    const pos = new Map<number, number[]>()
    for (const run of runs) run.steps.forEach((s, i) => pos.set(s.stepId, [...(pos.get(s.stepId) ?? []), i]))
    const avg = (id: number) => { const p = pos.get(id) ?? []; return p.length ? p.reduce((a, b) => a + b, 0) / p.length : 99 }

    const steps: OipStep[] = aggs.steps!.buckets.map((b) => {
      const hit = (((b.good as { hit: { hits: { hits: { _source: Record<string, unknown> }[] } } }).hit.hits.hits[0]) ?? (b.any as { hits: { hits: { _source: Record<string, unknown> }[] } }).hits.hits[0])?._source ?? {}
      const raw = { request: String(hit.request ?? ''), response: String(hit.response ?? '') }
      const g = guessStep(raw)
      return {
        stepId: Number(b.key), order: avg(Number(b.key)), runs: num(b, 'runs'), ...statusCounts(b),
        role: g.role, kind: g.kind, why: maskSecrets(g.why), ...(g.endpoint ? { endpoint: maskSecrets(g.endpoint) } : {}), ...(g.fileCreate ? { fileCreate: true } : {}), ...(g.varWrite ? { varWrite: true } : {}), ...(g.bizom !== undefined ? { bizom: g.bizom } : {}), ...(g.url ? { url: maskSecrets(g.url) } : {}),
        sample: { request: pretty(clean(raw.request), 3000), response: pretty(clean(raw.response), 3000) },
      }
    }).sort((a, b) => a.order - b.order)
    steps.forEach((s, i) => (s.order = i))
    return { jobId, clientIds: aggs.clients!.buckets.map((b) => Number(b.key)), from, to, steps, runs }
  }

  /**
   * The calls of one run, in the order they were made, masked: the first RUN_CALLS of each step, so a
   * step that runs late in a big run (a Post after thousands of Get pages) is never left out. The exact
   * counts per step are in the run itself (OipRun.steps).
   */
  async run(jobId: number, runId: number): Promise<OipCall[]> {
    const r = await this.search({
      size: 0,
      query: { bool: { filter: [{ term: { jobId } }, { term: { jobRunId: runId } }] } },
      aggs: { steps: { terms: { field: 'stepId', size: 100 }, aggs: { first: { top_hits: { size: RUN_CALLS, sort: [{ creationDate: { order: 'asc' } }] } } } } },
    })
    const buckets = ((r.aggregations as Record<string, Terms> | undefined)?.steps?.buckets ?? [])
    const hits = buckets.flatMap((b) => ((b.first as { hits: { hits: { _source: Record<string, unknown> }[] } }).hits.hits ?? []).map((h) => h._source))
      .sort((x, y) => Number(x.creationDate ?? 0) - Number(y.creationDate ?? 0))
    return hits.map((s) => ({
      stepId: Number(s.stepId), status: String(s.stepHistoryStatus ?? ''), start: Number(s.creationDate ?? 0), end: Number(s.lastUpdateDate ?? 0),
      header: clean(s.header), request: clean(s.request), response: clean(s.response),
    }))
  }
}
