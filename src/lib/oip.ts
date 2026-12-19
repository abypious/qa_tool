/**
 * OIP step history, the part both the server and the browser use: types, job links and what kind of
 * step made a call. One record = one API call; a run (jobRunId) is one trigger of the job.
 */

export type OipRole = 'token' | 'source' | 'destination' | 'variable' | 'script' | 'unknown'
export type OipKind = 'API' | 'SFTP' | 'DB' | 'Report' | 'Variable' | 'Script' | '?'

/** An OIP step seen in a job's history. */
export interface OipStep {
  stepId: number
  /** Position in a run (0 = first step the job calls). */
  order: number
  calls: number
  ok: number
  failed: number
  runs: number
  role: OipRole
  /** Bizom API (answers with Result / Reason), client API, or not known. */
  bizom?: boolean
  /** The URL, when the step logs it as its request (GET calls). */
  url?: string
  /** What it talks to: API, SFTP file, DB or Bizom report. */
  kind: OipKind
  /** A file step that builds the file (File create), not one that uploads it. */
  fileCreate?: boolean
  /** A global variable step that saves the value (write), not one that reads it. */
  varWrite?: boolean
  /** Where it goes: the URL (host + path), the DB table, … when the calls show it. */
  endpoint?: string
  /** Why it looks like this kind of step, in plain words. */
  why: string
  /** A recent successful call, masked and shortened. */
  sample?: { request: string; response: string }
}

export interface OipRunStep { stepId: number; calls: number; ok: number; failed: number }
export interface OipRun { runId: number; start: number; end: number; calls: number; ok: number; failed: number; steps: OipRunStep[] }
export interface OipJob { jobId: number; clientIds: number[]; from: number; to: number; steps: OipStep[]; runs: OipRun[] }
export interface OipCall { stepId: number; status: string; start: number; end: number; header: string; request: string; response: string }

/** What a sheet keeps about its OIP job: the job and which OIP step each sheet step is. */
export interface OipLink { jobId: number; clientId?: number; /** sheet step id → OIP step id */ match: Record<string, number> }

/** "6906", "#6906" or the admin link …/jobDetail/6906/edit?clientId=301 → job (and client). */
export function parseJobRef(text: string): { jobId: number; clientId?: number } | undefined {
  const t = text.trim()
  if (/^#?\d{1,10}$/.test(t)) return { jobId: Number(t.replace('#', '')) }
  const job = t.match(/jobDetail\/(\d{1,10})/i)?.[1] ?? t.match(/[?&]jobId=(\d{1,10})/i)?.[1]
  if (!job) return undefined
  const client = t.match(/[?&]clientId=(\d{1,10})/i)?.[1]
  return { jobId: Number(job), ...(client ? { clientId: Number(client) } : {}) }
}

const hostOf = (url: string) => { try { return new URL(url).hostname } catch { return '' } }
const parse = (s: string): unknown => { try { return JSON.parse(s) } catch { return undefined } }

export interface StepGuess { role: OipRole; kind: OipKind; bizom?: boolean; url?: string; endpoint?: string; fileCreate?: boolean; varWrite?: boolean; why: string }

/** How many records a body holds: the longest list in JSON, or the repeated elements in XML. */
export function recordCount(text: string): number | undefined {
  const t = (text ?? '').trim()
  const j = parse(t)
  if (j !== undefined) {
    let best = -1
    const walk = (v: unknown, depth: number) => {
      if (Array.isArray(v)) { best = Math.max(best, v.length); if (depth < 4) v.slice(0, 3).forEach((x) => walk(x, depth + 1)) }
      else if (v && typeof v === 'object' && depth < 4) Object.values(v).forEach((x) => walk(x, depth + 1))
    }
    walk(j, 0)
    return best >= 0 ? best : undefined
  }
  const child = t.startsWith('<') ? t.replace(/^<\?xml[^>]*>\s*/, '').match(/^<[\w:.-]+[^>]*>\s*<([\w:.-]+)/)?.[1] : undefined
  return child ? (t.match(new RegExp(`<${child}[\\s>]`, 'g')) ?? []).length : undefined
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
const short = (url: string) => { try { const u = new URL(url); return `${u.host}${u.pathname}` } catch { return url } }

/** What kind of step made these calls, from what it sent and got back. */
export function guessStep(call: { request: string; response: string }): StepGuess {
  const req = (call.request ?? '').trim().replace(/^"([\s\S]*)"$/, '$1')
  const res = (call.response ?? '').trim()
  const url = /^https?:\/\/\S+$/.test(req) ? req : undefined
  const body = parse(res)
  const keys = body && typeof body === 'object' && !Array.isArray(body) ? Object.keys(body) : []
  const has = (k: string) => keys.some((x) => x.toLowerCase() === k)
  const bizom = has('result') && has('reason') ? true : url ? /bizom/i.test(hostOf(url)) : keys.length ? false : undefined
  const n = recordCount(res)
  const got = n !== undefined ? `gets ${plural(n, 'record')} back` : 'gets data back'

  // Database: the request is an SQL statement.
  const sql = req.match(/^\s*(select|insert|update|delete|merge|exec|call|with)\b/i)
  if (sql) {
    const verb = sql[1]!.toUpperCase()
    const table = req.match(/\b(?:from|into|update|merge\s+into)\s+([\w.[\]"`]+)/i)?.[1]?.replace(/["`[\]]/g, '')
    const reads = verb === 'SELECT' || verb === 'WITH'
    return { role: reads ? 'source' : 'destination', kind: 'DB', endpoint: table ? `table ${table}` : undefined, why: `Runs SQL (${verb}${table ? ` on ${table}` : ''})${reads && n !== undefined ? ` and ${got}` : ''}` }
  }
  // Bizom report file link.
  if (has('filenamehash') || /"s3url"/i.test(res) || has('s3url')) return { role: 'source', kind: 'Report', bizom: true, url, endpoint: url && short(url), why: 'Gets a report file link back (filenamehash / S3 URL)' }
  // Global variables: a read asks for keys ["Key"]; a write sends {"Key": "value"}; both get the values back as a list.
  const asked = parse(req)
  if (Array.isArray(body)) {
    const key = (k: unknown) => typeof k === 'string' && /^[\w.-]{1,80}$/.test(k)
    if (Array.isArray(asked) && asked.length && asked.length <= 20 && asked.every(key)) {
      return { role: 'variable', kind: 'Variable', why: `Reads global variable ${(asked as string[]).join(', ')}` }
    }
    if (asked && typeof asked === 'object' && !Array.isArray(asked)) {
      const entries = Object.entries(asked)
      if (entries.length && entries.length <= 20 && entries.every(([k, v]) => key(k) && (v === null || typeof v !== 'object')) && body.length === entries.length) {
        return { role: 'variable', kind: 'Variable', varWrite: true, why: `Saves global variable ${entries.map(([k]) => k).join(', ')}` }
      }
    }
  }
  // Token / login.
  const login = /<password>|"password"\s*:|[?&]password=|<username>/i.test(req)
  const grant = /grant_type/i.test(req)
  if (login || grant || keys.some((k) => /^(token|access_token|id_token)$/i.test(k))) {
    return { role: 'token', kind: 'API', bizom, url, endpoint: url && short(url), why: login ? 'Sends a username and password, gets a token back' : grant ? 'Asks for a token (client credentials), gets a token back' : 'Gets a token back' }
  }
  // Files: the answer talks about a file, and no API was called.
  if (!url && !keys.length && /\b(file|upload|sftp|csv|folder|directory)\b/i.test(res)) {
    const uploads = /upload|moved|placed|sent|transferred/i.test(res)
    const creates = !uploads && /merged|created|generated|written|wrote/i.test(res)
    return { role: uploads || creates ? 'destination' : 'source', kind: 'SFTP', ...(creates ? { fileCreate: true } : {}), why: `Answers about a file: “${res.replace(/^"|"$/g, '').slice(0, 70)}”` }
  }
  if (/didn'?t try|validation error/i.test(res) && (!req || /^(null|java\.lang\.\w+@\w+)$/.test(req))) return { role: 'unknown', kind: '?', why: `OIP did not call it: “${res.replace(/^"|"$/g, '').slice(0, 70)}”` }
  // GraalVM script: OIP logs only the Java object it was handed as the request.
  if (/^[\w$.]+@[0-9a-f]{4,}$/i.test(req) && !/^java\.lang\./.test(req)) return { role: 'script', kind: 'Script', why: 'Runs a script on the data (GraalVM): only a Java object is logged as its request' }
  if (!req && !res) return { role: 'unknown', kind: '?', why: 'Nothing was logged for its calls' }
  if (url || res.length > req.length * 2) {
    return { role: 'source', kind: 'API', bizom, url, endpoint: url && short(url), why: url ? `Calls ${hostOf(url) || 'a URL'} and ${got}` : `Sends a small request and ${got}` }
  }
  const root = req.startsWith('<') ? req.replace(/^<\?xml[^>]*>\s*/, '').match(/^<([\w:.-]+)/)?.[1] : undefined
  const sent = recordCount(req)
  const what = root ? `<${root}>` : req.startsWith('{') || req.startsWith('[') ? 'JSON' : 'data'
  return { role: 'destination', kind: 'API', bizom, url, endpoint: url && short(url), why: `Sends ${what}${sent ? ` with ${plural(sent, 'record')}` : ''}${bizom ? '; Bizom answers Result / Reason' : ''}` }
}

/** Readable text for a cell: JSON indented, cut when very long. */
export function pretty(text: string, max = 6000): string {
  const t = (text ?? '').trim()
  if (!t) return ''
  const j = parse(t)
  const out = j !== undefined && typeof j === 'object' ? JSON.stringify(j, null, 2) : t
  return out.length > max ? `${out.slice(0, max)}\n… (cut: ${out.length} characters in all)` : out
}
