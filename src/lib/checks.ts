import { hasSecrets } from './mask.ts'
import type { QaDoc } from './types.ts'

/** Problems to look at before the sheet is shared. None of them block saving. */
export interface Issue {
  level: 'error' | 'warning'
  text: string
  caseId?: string
}

export function reviewDoc(doc: QaDoc): Issue[] {
  const issues: Issue[] = []
  if (!doc.ticketNo.trim()) issues.push({ level: 'warning', text: 'Ticket No is empty.' })
  if (!doc.client.trim()) issues.push({ level: 'warning', text: 'Client is empty.' })

  const seen = new Map<string, number>()
  for (const s of doc.steps) {
    if (!s.cases.length) issues.push({ level: 'warning', text: `Step “${s.title}” has no test cases and will be left out.` })
    for (const c of s.cases) {
      const id = c.tcId.trim()
      const label = id || '(no ID)'
      if (!id) issues.push({ level: 'error', text: `A test case in “${s.title}” has no test case ID.`, caseId: c.id })
      else seen.set(id, (seen.get(id) ?? 0) + 1)
      if (!c.status) issues.push({ level: 'error', text: `${label}: no status yet.`, caseId: c.id })
      if (c.status && !c.actual.trim() && !c.evidence.length) issues.push({ level: 'warning', text: `${label}: marked ${c.status} but has no actual output or screenshot.`, caseId: c.id })
      if (!c.expected.trim()) issues.push({ level: 'warning', text: `${label}: expected output is empty.`, caseId: c.id })
      if (hasSecrets(c.actual)) issues.push({ level: 'warning', text: `${label}: actual output contains credentials — they will be masked in the sheet.`, caseId: c.id })
    }
  }
  for (const [id, n] of seen) if (n > 1) issues.push({ level: 'warning', text: `${id} is used ${n} times.` })
  return issues
}
