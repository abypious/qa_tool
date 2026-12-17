import { uid, type Evidence, type QaDoc, type Step, type TestCase } from './types.ts'
import { baseTcId } from './library.ts'

/**
 * Finding the same QA sheet twice (uploaded twice, created twice) and resolving it:
 * identical copies are reduced to one; different ones get a side-by-side merge.
 */

/** Two sheets are "the same QA" when they are for the same interface (and ticket, when both have one). */
export function dupKey(d: Pick<QaDoc, 'interfaceName'>): string {
  return d.interfaceName.trim().toLowerCase().replace(/[\s-]+/g, '_')
}
export function sameQa(a: QaDoc, b: QaDoc): boolean {
  if (dupKey(a) !== dupKey(b)) return false
  const ta = a.ticketNo.trim(), tb = b.ticketNo.trim()
  return !ta || !tb || ta === tb
}

/** Groups of sheets that are the same QA (only groups of two or more). */
export function duplicateGroups(docs: QaDoc[]): QaDoc[][] {
  const groups: QaDoc[][] = []
  for (const d of docs) {
    const g = groups.find((x) => sameQa(x[0]!, d))
    if (g) g.push(d)
    else groups.push([d])
  }
  return groups.filter((g) => g.length > 1)
}

/** Cheap, stable text hash (FNV-1a) — enough to tell screenshots apart. */
export function hash(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) }
  return (h >>> 0).toString(16) + ':' + s.length
}

const CASE_FIELDS = ['tcId', 'input', 'expected', 'actual', 'status', 'remarks', 'testType'] as const
const HEADER_FIELDS = ['client', 'interfaceName', 'flow', 'ticketNo'] as const
type CaseField = (typeof CASE_FIELDS)[number]
const norm = (s: string) => s.replace(/\r\n/g, '\n').trim()

function imageKeys(d: QaDoc, c: TestCase, content = true): string[] {
  const byId = new Map(d.evidence.map((e) => [e.id, e]))
  const imgs = c.evidence.map((id) => byId.get(id)).filter((e): e is Evidence => !!e)
  if (!content) return imgs.map((e) => `${e.width}x${e.height}`) // without downloading the pictures: their sizes
  return imgs.map((e) => (e.dataUrl ? hash(e.dataUrl) : `id:${e.id}`))
}

/** Everything that ends up in the shared sheet, without ids, dates or who owns it. */
export function fingerprint(d: QaDoc, opts: { imageContent?: boolean } = {}): string {
  const content = opts.imageContent ?? true
  return JSON.stringify({
    h: HEADER_FIELDS.map((k) => norm(d[k])),
    n: norm(d.ticketNotes),
    s: d.steps.filter((s) => s.cases.length).map((s) => ({
      t: norm(s.title), p: s.presetId, a: norm(s.apiUsed),
      c: s.cases.map((c) => [...CASE_FIELDS.map((k) => norm(c[k])), imageKeys(d, c, content)]),
    })),
  })
}
export const identical = (a: QaDoc, b: QaDoc) => fingerprint(a) === fingerprint(b)
/**
 * Before any screenshot is downloaded: false means the two copies certainly differ (text, or number /
 * size of screenshots); true means they may be identical, and only the pictures can tell.
 */
export const maybeIdentical = (a: QaDoc, b: QaDoc) => fingerprint(a, { imageContent: false }) === fingerprint(b, { imageContent: false })

// ---------- differences ----------

export type DiffItem =
  | { key: string; kind: 'header'; field: (typeof HEADER_FIELDS)[number]; label: string; a: string; b: string }
  | { key: string; kind: 'api'; label: string; stepA: Step; stepB: Step; a: string; b: string }
  | { key: string; kind: 'case'; label: string; stepA: Step; stepB: Step; caseA: TestCase; caseB: TestCase; fields: { field: CaseField | 'screenshots'; a: string; b: string }[] }
  | { key: string; kind: 'onlyA'; label: string; step: Step; c: TestCase }
  | { key: string; kind: 'onlyB'; label: string; step: Step; c: TestCase }
  | { key: string; kind: 'stepOnlyB'; label: string; step: Step }

const stepKey = (s: Step) => `${s.presetId}|${norm(s.title).toLowerCase()}`

/** Pairs steps of `a` and `b` (same kind and name first, then same kind). */
function pairSteps(a: QaDoc, b: QaDoc): { pairs: [Step, Step][]; onlyB: Step[] } {
  const free = [...b.steps]
  const take = (pred: (s: Step) => boolean) => { const i = free.findIndex(pred); return i >= 0 ? free.splice(i, 1)[0] : undefined }
  const pairs: [Step, Step][] = []
  const unmatched: Step[] = []
  for (const s of a.steps) {
    const m = take((x) => stepKey(x) === stepKey(s))
    if (m) pairs.push([s, m]); else unmatched.push(s)
  }
  for (const s of unmatched) { const m = take((x) => x.presetId === s.presetId); if (m) pairs.push([s, m]) }
  return { pairs, onlyB: free }
}

/** Pairs test cases by TC ID (the n-th of an ID with the n-th), then by position for the rest. */
function pairCases(a: TestCase[], b: TestCase[]): { pairs: [TestCase, TestCase][]; onlyA: TestCase[]; onlyB: TestCase[] } {
  const free = [...b]
  const pairs: [TestCase, TestCase][] = []
  const onlyA: TestCase[] = []
  for (const c of a) {
    // TC_API_003, TC_BZ_API_003 and TC_CL_API_003 are the same test case (named for whose API it calls).
    const id = baseTcId(norm(c.tcId)).toUpperCase()
    const i = free.findIndex((x) => id !== '' && baseTcId(norm(x.tcId)).toUpperCase() === id)
    if (i >= 0) pairs.push([c, free.splice(i, 1)[0]!]); else onlyA.push(c)
  }
  // Same place, different id (renumbered): still the same test case when the input matches.
  for (const c of [...onlyA]) {
    const i = free.findIndex((x) => norm(x.input) === norm(c.input) && norm(c.input) !== '')
    if (i >= 0) { pairs.push([c, free.splice(i, 1)[0]!]); onlyA.splice(onlyA.indexOf(c), 1) }
  }
  return { pairs, onlyA, onlyB: free }
}

export function diffDocs(a: QaDoc, b: QaDoc): DiffItem[] {
  const out: DiffItem[] = []
  for (const f of HEADER_FIELDS) {
    if (norm(a[f]) !== norm(b[f])) out.push({ key: `h:${f}`, kind: 'header', field: f, label: { client: 'Client', interfaceName: 'Interface', flow: 'Flow', ticketNo: 'Ticket No' }[f], a: a[f], b: b[f] })
  }
  const { pairs, onlyB } = pairSteps(a, b)
  for (const [sa, sb] of pairs) {
    if (norm(sa.apiUsed) !== norm(sb.apiUsed)) out.push({ key: `api:${sa.id}`, kind: 'api', label: `${sa.title} · API USED`, stepA: sa, stepB: sb, a: sa.apiUsed, b: sb.apiUsed })
    const cp = pairCases(sa.cases, sb.cases)
    for (const [ca, cb] of cp.pairs) {
      const fields: { field: CaseField | 'screenshots'; a: string; b: string }[] = []
      for (const f of CASE_FIELDS) if (norm(ca[f]) !== norm(cb[f])) fields.push({ field: f, a: ca[f], b: cb[f] })
      const ia = imageKeys(a, ca), ib = imageKeys(b, cb)
      if (ia.join() !== ib.join()) fields.push({ field: 'screenshots', a: `${ia.length} screenshot${ia.length === 1 ? '' : 's'}`, b: `${ib.length} screenshot${ib.length === 1 ? '' : 's'}${ia.length === ib.length ? ' (different)' : ''}` })
      if (fields.length) out.push({ key: `c:${ca.id}`, kind: 'case', label: `${sa.title} · ${ca.tcId || cb.tcId || '(no id)'}`, stepA: sa, stepB: sb, caseA: ca, caseB: cb, fields })
    }
    for (const c of cp.onlyA) out.push({ key: `a:${c.id}`, kind: 'onlyA', label: `${sa.title} · ${c.tcId || '(no id)'}`, step: sa, c })
    for (const c of cp.onlyB) out.push({ key: `b:${c.id}`, kind: 'onlyB', label: `${sa.title} · ${c.tcId || '(no id)'}`, step: sa, c })
  }
  for (const s of onlyB) if (s.cases.length) out.push({ key: `sb:${s.id}`, kind: 'stepOnlyB', label: `Step ${s.title} (${s.cases.length} test case${s.cases.length === 1 ? '' : 's'})`, step: s })
  // Steps of A that B does not have show up as onlyA cases.
  const pairedA = new Set(pairs.map(([s]) => s.id))
  for (const s of a.steps) if (!pairedA.has(s.id)) for (const c of s.cases) out.push({ key: `a:${c.id}`, kind: 'onlyA', label: `${s.title} · ${c.tcId || '(no id)'}`, step: s, c })
  return out
}

/** What to take for each difference: 'a' keeps the existing sheet's version, 'b' takes the other one. Missing = 'a'. */
export type Choices = Record<string, 'a' | 'b'>

/** Default choice: the newer sheet wins, except that nothing is dropped (cases only in one sheet are kept). */
export function defaultChoices(items: DiffItem[], newer: 'a' | 'b'): Choices {
  return Object.fromEntries(items.map((it) => [it.key, it.kind === 'onlyA' ? 'a' : it.kind === 'onlyB' || it.kind === 'stepOnlyB' ? 'b' : newer]))
}

/**
 * The merged sheet: `a` (kept: its id, Drive link and dates) with the chosen parts of `b`.
 * For onlyA: 'a' keeps the case, 'b' drops it. For onlyB / stepOnlyB: 'b' adds it, 'a' leaves it out.
 */
export function mergeDocs(a: QaDoc, b: QaDoc, items: DiffItem[], choices: Choices): QaDoc {
  const pick = (k: string) => choices[k] ?? 'a'
  const out: QaDoc = structuredClone(a)
  const bImages = new Map(b.evidence.map((e) => [e.id, e]))
  const addImages = (ids: string[]) => ids.map((id) => {
    const e = bImages.get(id)
    if (!e) return null
    const copy = { ...e, id: uid() }
    out.evidence.push(copy)
    return copy.id
  }).filter((x): x is string => !!x)
  const fromB = (c: TestCase): TestCase => ({ ...structuredClone(c), id: uid(), evidence: addImages(c.evidence) })
  const stepOf = (id: string) => out.steps.find((s) => s.id === id)

  for (const it of items) {
    const choice = pick(it.key)
    if (it.kind === 'header' && choice === 'b') out[it.field] = it.b
    if (it.kind === 'api' && choice === 'b') { const s = stepOf(it.stepA.id); if (s) s.apiUsed = it.b }
    if (it.kind === 'case' && choice === 'b') {
      const s = stepOf(it.stepA.id)
      const i = s?.cases.findIndex((c) => c.id === it.caseA.id) ?? -1
      if (s && i >= 0) s.cases[i] = { ...fromB(it.caseB), id: it.caseA.id }
    }
    if (it.kind === 'onlyA' && choice === 'b') { const s = stepOf(it.step.id); if (s) s.cases = s.cases.filter((c) => c.id !== it.c.id) }
    if (it.kind === 'onlyB' && choice === 'b') { const s = stepOf(it.step.id); if (s) s.cases.push(fromB(it.c)) }
    if (it.kind === 'stepOnlyB' && choice === 'b') out.steps.push({ ...structuredClone(it.step), id: uid(), cases: it.step.cases.map(fromB) })
  }
  const used = new Set(out.steps.flatMap((s) => s.cases.flatMap((c) => c.evidence)))
  out.evidence = out.evidence.filter((e) => used.has(e.id))
  out.updatedAt = new Date().toISOString()
  return out
}

/** Which copy to keep when copies are identical: the one shared to Drive, else the oldest (the original). */
export function keeperOf(group: QaDoc[]): QaDoc {
  return [...group].sort((x, y) => Number(!!y.drive) - Number(!!x.drive) || x.createdAt.localeCompare(y.createdAt))[0]!
}
