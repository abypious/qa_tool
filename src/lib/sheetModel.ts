import { presetById } from './library.ts'
import { maskSecrets } from './mask.ts'
import { normalizeApiUsed } from './clean.ts'
import type { Evidence, QaDoc, Status, TestType } from './types.ts'

/**
 * The QA sheet exactly as it will be written: one model, used by both the preview and the .xlsx export,
 * so what you see is what gets shared.
 */

export const COLUMNS = ['STEP NO', 'TEST CASE ID', 'INPUT', 'EXPECTED OUTPUT', 'ACTUAL OUTPUT', 'STATUS', 'API USED', 'REMARKS', 'Test type'] as const

export interface SheetRow {
  caseId: string
  stepId: string
  /** Text for the merged STEP NO cell; only on the step's first row. */
  stepLabel?: string
  stepSpan: number
  tcId: string
  input: string
  expected: string
  actual: string
  /** Evidence sheet holding this case's screenshots: the ACTUAL OUTPUT cell links to it. */
  evidenceSheet?: string
  status: Status
  /** Text for the merged API USED cell; only on the step's first row. */
  apiUsed?: string
  apiSpan: number
  remarks: string
  testType: TestType
}

export interface EvidenceSheet {
  name: string
  caseId: string
  title: string
  images: Evidence[]
}

export interface SheetModel {
  header: [string, string][]
  rows: SheetRow[]
  evidence: EvidenceSheet[]
}

export function buildSheet(doc: QaDoc): SheetModel {
  const header: [string, string][] = [
    ['Client', doc.client],
    ['Interface', doc.interfaceName],
    ['Flow', doc.flow],
    ['Ticket No', doc.ticketNo],
  ]
  const byId = new Map(doc.evidence.map((e) => [e.id, e]))
  const rows: SheetRow[] = []
  const evidence: EvidenceSheet[] = []
  let stepNo = 0

  for (const step of doc.steps) {
    if (!step.cases.length) continue
    const preset = presetById(step.presetId)
    const numbered = preset?.numbered ?? true
    const apiUsed = maskSecrets(normalizeApiUsed(step.apiUsed, preset?.apiLabel ?? ''))
    if (numbered) stepNo++
    const span = step.cases.length
    step.cases.forEach((c, i) => {
      const images = c.evidence.map((id) => byId.get(id)).filter((e): e is Evidence => !!e)
      let actual = maskSecrets(c.actual.trim())
      let evidenceSheet: string | undefined
      if (images.length) {
        const name = `Sheet${evidence.length + 2}`
        evidence.push({ name, caseId: c.id, title: `${c.tcId} — ${c.input || c.expected}`.trim(), images })
        evidenceSheet = name
        actual = actual ? `${actual}\n\n(see ${name})` : name
      }
      rows.push({
        caseId: c.id,
        stepId: step.id,
        stepLabel: i === 0 ? (numbered ? `${stepNo}\n\n${step.title}` : step.title) : undefined,
        stepSpan: i === 0 ? span : 0,
        tcId: c.tcId,
        input: c.input,
        expected: c.expected,
        actual,
        evidenceSheet,
        status: c.status,
        apiUsed: i === 0 ? apiUsed : undefined,
        apiSpan: i === 0 ? span : 0,
        remarks: c.remarks,
        testType: c.testType,
      })
    })
  }
  return { header, rows, evidence }
}

export const STATUS_COLORS: Record<Exclude<Status, ''>, { fill: string; text: string }> = {
  Passed: { fill: 'D9EAD3', text: '137333' },
  'Partially passed': { fill: 'FFF2CC', text: '7F6000' },
  Failed: { fill: 'F4CCCC', text: 'A50E0E' },
}
