import { blankCase, nextTcId } from './library.ts'
import { uid, type QaDoc, type Step, type TestCase } from './types.ts'

/**
 * Pure edits on a QA sheet, shared by the step editor and the sheet view:
 * moving / copying test cases between steps and screenshots between test cases.
 */

export function findCase(d: QaDoc, caseId: string): { step: Step; c: TestCase; index: number } | undefined {
  for (const step of d.steps) {
    const index = step.cases.findIndex((c) => c.id === caseId)
    if (index >= 0) return { step, c: step.cases[index]!, index }
  }
}

const allTcIds = (d: QaDoc) => d.steps.flatMap((s) => s.cases.map((c) => c.tcId))
const tcPrefix = (tcId: string) => tcId.replace(/\d+$/, '') || 'TC_'

/** Drops screenshots no test case uses any more. */
export function dropUnusedEvidence(d: QaDoc): QaDoc {
  const used = new Set(d.steps.flatMap((s) => s.cases.flatMap((c) => c.evidence)))
  return d.evidence.every((e) => used.has(e.id)) ? d : { ...d, evidence: d.evidence.filter((e) => used.has(e.id)) }
}

/** Puts `c` into step `toStepId` before `beforeCaseId` (or at the end). */
function insertCase(d: QaDoc, c: TestCase, toStepId: string, beforeCaseId: string | null): QaDoc {
  return {
    ...d,
    steps: d.steps.map((s) => {
      if (s.id !== toStepId) return s
      const cases = [...s.cases]
      const at = beforeCaseId ? cases.findIndex((x) => x.id === beforeCaseId) : -1
      cases.splice(at >= 0 ? at : cases.length, 0, c)
      return { ...s, cases }
    }),
  }
}

/** Moves a test case to another place, in the same or another step. */
export function moveCase(d: QaDoc, caseId: string, toStepId: string, beforeCaseId: string | null): QaDoc {
  if (caseId === beforeCaseId) return d
  const found = findCase(d, caseId)
  if (!found) return d
  const without = { ...d, steps: d.steps.map((s) => (s.id === found.step.id ? { ...s, cases: s.cases.filter((x) => x.id !== caseId) } : s)) }
  return insertCase(without, found.c, toStepId, beforeCaseId)
}

/**
 * Copies a test case (from this sheet, or one copied earlier) into a step. The copy gets the next free
 * TC ID of its kind and keeps its text; screenshots are shared, so they are not stored twice.
 */
export function copyCase(d: QaDoc, source: TestCase, toStepId: string, beforeCaseId: string | null): { doc: QaDoc; id: string } {
  const copy: TestCase = { ...structuredClone(source), id: uid(), tcId: nextTcId(tcPrefix(source.tcId), allTcIds(d)) }
  const known = new Set(d.evidence.map((e) => e.id))
  copy.evidence = copy.evidence.filter((id) => known.has(id))
  return { doc: insertCase(d, copy, toStepId, beforeCaseId), id: copy.id }
}

/** A new empty test case next to `caseId` (`after` = below it), numbered like its neighbour. */
export function insertBlankCase(d: QaDoc, caseId: string, after: boolean): { doc: QaDoc; id: string } {
  const found = findCase(d, caseId)
  if (!found) return { doc: d, id: '' }
  const c = blankCase(nextTcId(tcPrefix(found.c.tcId), allTcIds(d)))
  const before = after ? found.step.cases[found.index + 1]?.id ?? null : caseId
  return { doc: insertCase(d, c, found.step.id, before), id: c.id }
}

export function removeCase(d: QaDoc, caseId: string): QaDoc {
  return dropUnusedEvidence({ ...d, steps: d.steps.map((s) => ({ ...s, cases: s.cases.filter((c) => c.id !== caseId) })) })
}

/** Moves a test case one place up or down inside its step. */
export function shiftCase(d: QaDoc, caseId: string, by: -1 | 1): QaDoc {
  const found = findCase(d, caseId)
  if (!found) return d
  const to = found.index + by
  if (to < 0 || to >= found.step.cases.length) return d
  const cases = [...found.step.cases]
  ;[cases[found.index], cases[to]] = [cases[to]!, cases[found.index]!]
  return { ...d, steps: d.steps.map((s) => (s.id === found.step.id ? { ...s, cases } : s)) }
}

const mapCase = (d: QaDoc, caseId: string, fn: (c: TestCase) => TestCase): QaDoc => ({
  ...d,
  steps: d.steps.map((s) => (s.cases.some((c) => c.id === caseId) ? { ...s, cases: s.cases.map((c) => (c.id === caseId ? fn(c) : c)) } : s)),
})

/** Moves a screenshot to a test case (the same one to reorder), before `beforeId` or at the end. */
export function moveImage(d: QaDoc, imageId: string, fromCaseId: string, toCaseId: string, beforeId: string | null): QaDoc {
  if (imageId === beforeId) return d
  const out = mapCase(d, fromCaseId, (c) => ({ ...c, evidence: c.evidence.filter((x) => x !== imageId) }))
  return mapCase(out, toCaseId, (c) => {
    const ev = c.evidence.filter((x) => x !== imageId)
    const at = beforeId ? ev.indexOf(beforeId) : -1
    ev.splice(at >= 0 ? at : ev.length, 0, imageId)
    return { ...c, evidence: ev }
  })
}

/** Pastes a copy of a screenshot into a test case. */
export function copyImage(d: QaDoc, imageId: string, toCaseId: string, beforeId: string | null): QaDoc {
  const src = d.evidence.find((e) => e.id === imageId)
  if (!src) return d
  const copy = { ...src, id: uid() }
  const out = { ...d, evidence: [...d.evidence, copy] }
  return mapCase(out, toCaseId, (c) => {
    const ev = [...c.evidence]
    const at = beforeId ? ev.indexOf(beforeId) : -1
    ev.splice(at >= 0 ? at : ev.length, 0, copy.id)
    return { ...c, evidence: ev }
  })
}

export function removeImage(d: QaDoc, imageId: string, caseId: string): QaDoc {
  return dropUnusedEvidence(mapCase(d, caseId, (c) => ({ ...c, evidence: c.evidence.filter((x) => x !== imageId) })))
}

/** Cells copied from Excel / Google Sheets: tab separated, quoted when a cell has line breaks. */
export function parseTsv(t: string): string[][] {
  const rows: string[][] = [[]]
  let cur = ''
  let quoted = false
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!
    if (quoted) {
      if (ch === '"' && t[i + 1] === '"') { cur += '"'; i++ } else if (ch === '"') quoted = false
      else cur += ch
    } else if (ch === '"' && cur === '') quoted = true
    else if (ch === '\t') { rows[rows.length - 1]!.push(cur); cur = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && t[i + 1] === '\n') i++
      rows[rows.length - 1]!.push(cur); cur = ''; rows.push([])
    } else cur += ch
  }
  rows[rows.length - 1]!.push(cur)
  if (rows.length > 1 && rows[rows.length - 1]!.every((x) => !x)) rows.pop()
  return rows
}

/** "Sheet3" or "some text (see Sheet3)": an ACTUAL OUTPUT cell pointing at a screenshot sheet. */
export const SHEET_REF_CELL = /^(?:([\s\S]*?)\s*\(see (Sheet\d+)\)|(Sheet\d+))\s*$/i

/**
 * Gives test case `caseId` exactly the screenshots of `sheet` (shared, not copied), with `text` as its
 * actual output: in the export both rows then link to the same evidence sheet.
 */
export function shareEvidence(d: QaDoc, caseId: string, imageIds: string[], text: string): QaDoc {
  return dropUnusedEvidence({
    ...d,
    steps: d.steps.map((s) => ({ ...s, cases: s.cases.map((c) => (c.id === caseId ? { ...c, actual: text, evidence: [...imageIds] } : c)) })),
  })
}
