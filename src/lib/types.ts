import type { OipLink } from './oip.ts'

export const STATUSES = ['Passed', 'Partially passed', 'Failed'] as const
export type Status = '' | (typeof STATUSES)[number]

export const TEST_TYPES = ['Positive', 'Negative', 'Validation'] as const
export type TestType = (typeof TEST_TYPES)[number]

/** People who do QA. The first one is the default owner of a new sheet. */
export const OWNERS = ['Aby Pious', 'Austin Nilavoor', 'Jithin T', 'Sandra', 'Kartheek', 'Vaishishta'] as const
export const DEFAULT_OWNER: string = OWNERS[0]
/** Sheets made before owners existed belong to the default owner. */
export const ownerOf = (doc: Pick<QaDoc, 'owner'>) => doc.owner?.trim() || DEFAULT_OWNER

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
  /** File name on the server, once uploaded (e.g. "ev_x.png"). */
  file?: string
}

export interface QaDoc {
  id: string
  ticketNo: string
  client: string
  interfaceName: string
  /** "API to File", "File to API", "API to API", "File to File" */
  flow: string
  /** Who does this QA (one of OWNERS, or any name). */
  owner?: string
  /** dd-mm-yyyy, used in the file name */
  date: string
  /** Redmine ticket description / comments pasted by the user. */
  ticketNotes: string
  steps: Step[]
  evidence: Evidence[]
  /** The Google Sheet made from this QA sheet; `hash` = content when it was last uploaded. */
  drive?: { fileId: string; link: string; savedAt: string; hash?: string }
  /** The OIP job this sheet tests and which of its steps is which sheet step (team only). */
  oip?: OipLink
  createdAt: string
  updatedAt: string
}

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)

export const today = () => {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()}`
}

/** Redmine ticket page, e.g. https://greenpine.idc.tarento.com/issues/86526 (only for a ticket number). */
export const TICKET_BASE = 'https://greenpine.idc.tarento.com/issues/'
export const ticketUrl = (ticketNo: string): string | null => {
  const t = ticketNo.trim().replace(/^#/, '')
  return /^\d+$/.test(t) ? TICKET_BASE + t : null
}

export const sheetFileName = (doc: Pick<QaDoc, 'interfaceName' | 'date'>) =>
  `STCD_${doc.interfaceName.trim() || 'Untitled'}_${doc.date}`

export function progress(doc: QaDoc) {
  const all = doc.steps.flatMap((s) => s.cases)
  const count = (s: Status) => all.filter((c) => c.status === s).length
  return { total: all.length, passed: count('Passed'), partial: count('Partially passed'), failed: count('Failed'), open: count('') }
}

/** Accepts a pasted file name too: "STCD_X_To_Y_Dev_11-12-2026.xlsx" → "X_To_Y_Dev" (+ its date). */
export function normalizeName(raw: string): { name: string; date?: string } {
  let name = raw.trim().replace(/\.xlsx?$/i, '').replace(/^STCD_/i, '').replace(/\(\d+\)$/, '')
  const m = name.match(/_(\d{2}-\d{2}-\d{4})$/)
  if (m) name = name.slice(0, -m[0].length)
  return { name, date: m?.[1] }
}
