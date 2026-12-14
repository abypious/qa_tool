export const STATUSES = ['Passed', 'Partially passed', 'Failed'] as const
export type Status = '' | (typeof STATUSES)[number]

export const TEST_TYPES = ['Positive', 'Negative', 'Validation'] as const
export type TestType = (typeof TEST_TYPES)[number]

export interface TestCase {
  id: string
  tcId: string
  input: string
  expected: string
  actual: string
  status: Status
  remarks: string
  testType: TestType
  /** Evidence ids (screenshots) attached to this case; exported to their own sheet. */
  evidence: string[]
}

export interface Step {
  id: string
  /** Library preset this step was made from. */
  presetId: string
  /** Label in the STEP NO column, e.g. "Token", "File read", "Post_API". */
  title: string
  /** Goes to the API USED column (URL, or the SFTP connection string for file steps). */
  apiUsed: string
  cases: TestCase[]
}

export interface Evidence {
  id: string
  name: string
  /** data:image/png;base64,... */
  dataUrl: string
  width: number
  height: number
}

export interface QaDoc {
  id: string
  ticketNo: string
  client: string
  interfaceName: string
  /** "API to File", "File to API", "API to API", "File to File" */
  flow: string
  /** dd-mm-yyyy, used in the file name */
  date: string
  /** Redmine ticket description / comments pasted by the user. */
  ticketNotes: string
  steps: Step[]
  evidence: Evidence[]
  drive?: { fileId: string; link: string; savedAt: string }
  createdAt: string
  updatedAt: string
}

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)

export const today = () => {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()}`
}

export const sheetFileName = (doc: Pick<QaDoc, 'interfaceName' | 'date'>) =>
  `STCD_${doc.interfaceName.trim() || 'Untitled'}_${doc.date}`

export function progress(doc: QaDoc) {
  const all = doc.steps.flatMap((s) => s.cases)
  const count = (s: Status) => all.filter((c) => c.status === s).length
  return { total: all.length, passed: count('Passed'), partial: count('Partially passed'), failed: count('Failed'), open: count('') }
}
