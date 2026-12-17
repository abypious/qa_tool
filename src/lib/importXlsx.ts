import ExcelJS from 'exceljs'
import { allPresets, available, presetById } from './library.ts'
import { detectInterface, FLOWS } from './detect.ts'
import { normalizeApiUsed } from './clean.ts'
import { STATUSES, TEST_TYPES, uid, type Evidence, type Status, type Step, type TestCase, type TestType } from './types.ts'

/**
 * Reads an existing QA sheet (.xlsx, e.g. a Google Sheet downloaded as Excel) back into steps and test cases,
 * so an old sheet can be reused and only the parts that differ edited.
 */

export interface ImportedSheet {
  ticketNo: string
  client: string
  interfaceName: string
  flow: string
  steps: Step[]
  evidence: Evidence[]
  /** Things the user should know: screenshots that were not linked from any test case, notes on screenshot sheets… */
  warnings: string[]
  /** Links to tabs of the original Google Sheet (…/edit?gid=123): which screenshot sheet each one is. */
  links: GidLink[]
  /** Every screenshot sheet in the file, in tab order. */
  sheets: ScreenshotSheet[]
  /** Steps before gid links are applied (explicit "Sheet 3" references already are). */
  baseSteps: Step[]
  allEvidence: Evidence[]
  baseWarnings: string[]
}

export interface ScreenshotSheet { key: string; name: string; ids: string[]; notes: string[] }
export interface GidLink {
  gid: string
  /** Screenshot sheet key ("sheet3"), or '' when unknown / not a screenshot. */
  sheet: string
  /** How `sheet` was found: from a link whose text names the sheet, a guess by order, or nothing. */
  how: 'named' | 'guessed' | 'none'
  /** TC IDs whose ACTUAL OUTPUT has this link. */
  tcIds: string[]
  /** Case ids, to attach the screenshots to. */
  caseIds: string[]
}

/** Google Sheets tab links: https://docs.google.com/spreadsheets/d/<doc>/edit?gid=390722709#gid=390722709 */
const GID_LINK = /https?:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]+)[^\s"'<>]*?[#?&]gid=(\d+)[^\s"'<>]*/g

/** The link a cell points to, if it is a hyperlink cell. */
function cellLink(v: Cell): string {
  return v && typeof v === 'object' && 'hyperlink' in v ? String((v as { hyperlink: unknown }).hyperlink ?? '') : ''
}

type Cell = ExcelJS.CellValue

/** Plain text of a cell: rich text, links and formulas included. */
export function cellText(v: Cell): string {
  if (v == null) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  if (typeof v === 'object') {
    if ('richText' in v && Array.isArray(v.richText)) return v.richText.map((t) => t.text).join('')
    if ('text' in v) return cellText((v as { text: Cell }).text)
    if ('result' in v) return cellText((v as { result: Cell }).result)
    if ('error' in v) return ''
  }
  return String(v)
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')

const HEADINGS: Record<string, keyof Row> = {
  'step no': 'step', 'test case id': 'tcId', input: 'input', 'expected output': 'expected', 'actual output': 'actual',
  status: 'status', 'api used': 'apiUsed', remarks: 'remarks', 'test type': 'testType',
}
interface Row { step: string; tcId: string; input: string; expected: string; actual: string; status: string; apiUsed: string; remarks: string; testType: string; actualLink?: string }

export function toStatus(s: string): Status {
  const t = norm(s)
  if (!t) return ''
  if (t.startsWith('partial')) return 'Partially passed'
  if (t.startsWith('pass')) return 'Passed'
  if (t.startsWith('fail')) return 'Failed'
  return STATUSES.find((x) => norm(x) === t) ?? ''
}
export function toTestType(s: string): TestType {
  return TEST_TYPES.find((x) => norm(x) === norm(s)) ?? (/neg/i.test(s) ? 'Negative' : /pos/i.test(s) ? 'Positive' : 'Validation')
}

/** "1\n\nToken" → { title: "Token" }, "3 Get_API" → "Get_API", "1" → "". */
export function splitStepLabel(label: string): string {
  return label.replace(/^\s*\d+\s*[.)-]?\s*/, '').replace(/\s+/g, ' ').trim()
}

/** Which library step this most likely is, from its label, test cases and API USED. */
/**
 * Which check a test case belongs to, when it is one: mapping, job settings or subloop. Known by its
 * TC ID (TC_MAP_…, TC_JOB_…, TC_SUB_…), or for a case without such an ID, by what it says.
 */
export function checkOf(row: Pick<Row, 'tcId' | 'input' | 'expected'>): 'mapping' | 'job' | 'subloop' | 'graalvm' | 'global-variable' | undefined {
  const id = row.tcId.trim().toUpperCase()
  if (/^TC_MAP_/.test(id)) return 'mapping'
  if (/^TC_JOB_/.test(id)) return 'job'
  if (/^TC_SUB_/.test(id)) return 'subloop'
  if (/^TC_GVM_/.test(id)) return 'graalvm'
  if (/^TC_GV_/.test(id)) return 'global-variable'
  if (/^TC_[A-Z]+_/.test(id)) return undefined // another family (API, SFTP, DB…): stays in its step
  const text = `${row.input} ${row.expected}`.toLowerCase()
  if (/\bmapping is (done|correct)|\bfield mapping\b/.test(text)) return 'mapping'
  if (/\bjob setting|\bjob is scheduled|\bscheduler\b/.test(text)) return 'job'
  return undefined
}

/**
 * Mapping and job-settings test cases are often typed under the last step in the sheets (inside its
 * merged STEP NO cell). They become steps of their own, right after the step they were under.
 */
export function splitChecks<G extends { label: string; apiUsed: string; rows: Pick<Row, 'tcId' | 'input' | 'expected'>[]; preset?: string }>(groups: G[]): void {
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i]!
    const own = /sub\s*-?loop|mapping|\bjob\b|schedul|graal|global\s*var/i.test(g.label) // already a check step: leave it
    if (own || g.preset) continue
    const kinds = g.rows.map(checkOf)
    if (kinds.every((k) => k && k === kinds[0])) { g.preset = kinds[0]; continue } // the whole step is that check
    if (!kinds.some(Boolean)) continue
    const extra: G[] = []
    for (const kind of ['mapping', 'subloop', 'job', 'graalvm', 'global-variable'] as const) {
      const rows = g.rows.filter((_, j) => kinds[j] === kind)
      if (rows.length) extra.push({ ...g, label: '', apiUsed: '', rows, preset: kind })
    }
    g.rows = g.rows.filter((_, j) => !kinds[j]) as G['rows']
    groups.splice(i + 1, 0, ...extra)
    i += extra.length
  }
}

export function guessPreset(title: string, cases: Pick<Row, 'tcId' | 'input' | 'expected'>[], apiUsed: string, flow = ''): string {
  const label = title.toLowerCase()
  const text = cases.map((c) => `${c.tcId} ${c.input} ${c.expected}`).join(' ').toLowerCase()
  const api = (apiUsed.includes('|') ? apiUsed : normalizeApiUsed(apiUsed, 'API URL')).toLowerCase()
  const bizomApi = /^https?:\/\/[^/?#]*bizom/.test(api)
  const sftp = api.includes('|') || /username:|host:/.test(api) || /tc_sftp|sftp/.test(text)
  const exact = allPresets().find((p) => p.title.toLowerCase() === label)

  if (/sub\s*-?loop/.test(label)) return 'subloop'
  if (/graal|\bgvm\b/.test(label) || /\btc_gvm_/.test(text)) return 'graalvm'
  if (/global\s*var/.test(label) || /\btc_gv_/.test(text)) return 'global-variable'
  if (/mapping/.test(label)) return 'mapping'
  if (/requirement|business rule/.test(label)) return 'requirement'
  if (/\bjob\b|schedul/.test(label)) return 'job'
  if (/s3/.test(label) || /fetchs3url/.test(api)) return 'bizom-report-s3'
  if (/report/.test(label) || /reports\.bizom|emailreport/.test(api)) return 'bizom-report'
  if (/\bdb\b|db_|database|\bsql\b|jdbc|table/.test(label) || /tc_db_/.test(text)) {
    if (/write|insert|upsert|target|dest/.test(label) || /to db/i.test(flow)) return 'dest-db'
    if (/read|source|fetch|get/.test(label) || /db to/i.test(flow)) return 'source-db'
    return /insert|inserted|updated in/.test(text) ? 'dest-db' : 'source-db'
  }
  if (/token/.test(label) || (!label && /oauth|login|token/.test(api))) {
    return /client/.test(label) || (/tc_cl_/.test(text) && !bizomApi) ? 'client-token' : 'bizom-token'
  }
  if (/file|sftp|read|write/.test(label) || (!label && sftp)) {
    if (/read/.test(label)) return 'file-read'
    if (/write|file_step/.test(label)) return 'file-write'
    if (/api to file|file to file/i.test(flow) && !/file to file/i.test(flow)) return 'file-write'
    if (/file to (api|file)/i.test(flow)) return 'file-read'
    return /written|write|generated|created in|uploaded to (the )?(sftp|path)|placed in (the )?(output|target)/.test(text) ? 'file-write' : 'file-read'
  }
  if (/post/.test(label)) return bizomApi ? 'bizom-post' : 'client-post'
  if (/get/.test(label)) return bizomApi ? 'bizom-get' : 'client-get'
  if (exact) return exact.id
  if (/post|push|insert|upsert/.test(text)) return bizomApi ? 'bizom-post' : 'client-post'
  if (api) return bizomApi ? 'bizom-get' : 'client-get'
  return 'requirement'
}

/** A screenshot reference in ACTUAL OUTPUT: "Sheet 3", "Sheet3", "(see Sheet5)". */
const SHEET_REF = /\bsheet\s*(\d+)\b/gi
const sheetKey = (name: string) => name.replace(/\s+/g, '').toLowerCase()

/** Removes "Sheet 3" / "(see Sheet3)" / "refer Sheet 2" from the actual output: the export adds a fresh link. */
export function stripSheetRefs(actual: string): string {
  return actual
    .replace(/\(\s*(?:please\s+)?(?:see|refer(?:\s+to)?)?\s*sheet\s*\d+\s*\)/gi, '')
    .replace(/\b(?:please\s+)?(?:see|refer(?:\s+to)?)\s+sheet\s*\d+\b/gi, '')
    .replace(/^\s*(?:sheet\s*\d+[\s,&/and]*)+$/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function base64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

/** Width and height from a PNG or JPEG header. */
export function imageSize(b: Uint8Array): { width: number; height: number } | null {
  if (b[0] === 0x89 && b[1] === 0x50) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
    return { width: v.getUint32(16), height: v.getUint32(20) }
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue }
      const m = b[i + 1]!
      const len = (b[i + 2]! << 8) | b[i + 3]!
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return { height: (b[i + 5]! << 8) | b[i + 6]!, width: (b[i + 7]! << 8) | b[i + 8]! }
      }
      i += 2 + len
    }
  }
  return null
}

export async function importQaWorkbook(data: ArrayBuffer, fileName = ''): Promise<ImportedSheet> {
  const wb = new ExcelJS.Workbook()
  try {
    await wb.xlsx.load(data)
  } catch {
    throw new Error('This file could not be read as an Excel workbook. In Google Sheets use File → Download → Microsoft Excel (.xlsx).')
  }
  const ws = wb.worksheets[0]
  if (!ws) throw new Error('The workbook has no sheets.')
  const warnings: string[] = []

  // Header block: "Client", "Interface", "Flow", "Ticket No" in column A.
  const header: Record<string, string> = {}
  let headRow = 0
  for (let r = 1; r <= Math.min(ws.rowCount, 20) && !headRow; r++) {
    const a = norm(cellText(ws.getCell(r, 1).value))
    if (a === 'step no') { headRow = r; break }
    if (a) header[a] = cellText(ws.getCell(r, 2).value).trim()
  }
  if (!headRow) throw new Error('Could not find the test case table (a row starting with "STEP NO") in the first sheet.')

  const cols: Partial<Record<keyof Row, number>> = {}
  ws.getRow(headRow).eachCell((c, col) => {
    const k = HEADINGS[norm(cellText(c.value))]
    if (k && !cols[k]) cols[k] = col
  })
  for (const k of ['tcId', 'input', 'expected'] as const) {
    if (!cols[k]) throw new Error(`The test case table has no "${Object.keys(HEADINGS).find((h) => HEADINGS[h] === k)!.toUpperCase()}" column.`)
  }

  // Merged STEP NO cells tell which rows belong to one step.
  const merges = ((ws.model as unknown as { merges?: string[] }).merges ?? [])
  const stepCol = cols.step ?? 1
  const masterOf = new Map<number, number>()
  for (const m of merges) {
    const [a, b] = m.split(':')
    const s = ws.getCell(a!), e = ws.getCell(b!)
    if (Number(s.col) !== stepCol || Number(e.col) !== stepCol) continue
    for (let r = Number(s.row); r <= Number(e.row); r++) masterOf.set(r, Number(s.row))
  }

  // Screenshot sheets by name ("Sheet 7" and "Sheet7" are the same).
  const evidence: Evidence[] = []
  const sheetImages = new Map<string, ScreenshotSheet>()
  for (const s of wb.worksheets.slice(1)) {
    const imgs = s.getImages()
      .map((im) => ({ im, row: im.range.tl.nativeRow, col: im.range.tl.nativeCol }))
      .sort((x, y) => x.row - y.row || x.col - y.col)
    const ids: string[] = []
    imgs.forEach(({ im }, i) => {
      const media = wb.getImage(Number(im.imageId)) as { buffer?: ArrayBuffer | Uint8Array; base64?: string; extension?: string }
      const ext = (media.extension ?? 'png').toLowerCase()
      let bytes: Uint8Array | undefined
      if (media.buffer) bytes = media.buffer instanceof Uint8Array ? media.buffer : new Uint8Array(media.buffer)
      else if (media.base64) bytes = Uint8Array.from(atob(media.base64.replace(/^data:[^,]+,/, '')), (c) => c.charCodeAt(0))
      const size = bytes && imageSize(bytes)
      if (!bytes || !size || !/^(png|jpe?g)$/.test(ext)) {
        warnings.push(`${s.name}: picture ${i + 1} is not a PNG/JPEG and was skipped.`)
        return
      }
      const mime = ext === 'png' ? 'image/png' : 'image/jpeg'
      const ev: Evidence = { id: uid(), name: `${s.name.trim()}-${i + 1}.${ext === 'png' ? 'png' : 'jpg'}`, dataUrl: `data:${mime};base64,${base64(bytes)}`, ...size }
      evidence.push(ev)
      ids.push(ev.id)
    })
    const notes = new Set<string>()
    s.eachRow((row) => row.eachCell((c) => { const t = cellText(c.value).trim(); if (t.length > 3 && !/back to sheet1$/i.test(t)) notes.add(t) /* skip our own back-link title */ }))
    sheetImages.set(sheetKey(s.name), { key: sheetKey(s.name), name: s.name.trim(), ids, notes: [...notes] })
  }

  // Test case rows grouped into steps.
  const get = (r: number, k: keyof Row) => (cols[k] ? cellText(ws.getCell(r, cols[k]!).value) : '')
  interface Group { label: string; apiUsed: string; rows: Row[]; preset?: string }
  const groups: Group[] = []
  let lastKey = ''
  const used = new Set<string>()
  for (let r = headRow + 1; r <= ws.rowCount; r++) {
    const row = Object.fromEntries((Object.keys(HEADINGS).map((h) => HEADINGS[h]!)).map((k) => [k, get(r, k)])) as unknown as Row
    if (cols.actual) row.actualLink = cellLink(ws.getCell(r, cols.actual).value)
    if (![row.tcId, row.input, row.expected, row.actual, row.remarks].some((v) => v.trim())) continue
    const master = masterOf.get(r)
    const label = row.step.trim()
    const key = master ? `m${master}` : label ? `t${label}` : lastKey
    if (!groups.length || key !== lastKey || !key) groups.push({ label: master ? cellText(ws.getCell(master, stepCol).value).trim() : label, apiUsed: '', rows: [] })
    lastKey = key || `r${r}`
    const g = groups[groups.length - 1]!
    // API USED is merged over the step, so it is read on the step's first row; text further down is a stray note.
    if (!g.rows.length) g.apiUsed = row.apiUsed.trim()
    else if (row.apiUsed.trim() && row.apiUsed.trim() !== g.apiUsed) warnings.push(`Row ${r}: “${row.apiUsed.trim().slice(0, 60)}” in API USED is not at the start of its step, so it was left out.`)
    g.rows.push(row)
  }
  if (!groups.length) throw new Error('The test case table is empty.')
  splitChecks(groups)

  const fromName = fileName.replace(/\.xlsx?$/i, '').replace(/^STCD_/i, '').replace(/\(\d+\)$/, '').replace(/_\d{2}-\d{2}-\d{4}$/, '')
  const interfaceName = header['interface'] || fromName
  const flow = FLOWS.find((f) => norm(f) === norm(header['flow'] ?? '')) ?? (header['flow'] || detectInterface(interfaceName).flow)

  // Links to tabs of the original Google Sheet. The most common spreadsheet id is this sheet; others are kept as plain links.
  const allRows = groups.flatMap((g) => g.rows)
  const docCount = new Map<string, number>()
  const gidsOf = (row: Row) => {
    const found = [...`${row.actualLink ?? ''} ${row.actual}`.matchAll(GID_LINK)].map((m) => ({ doc: m[1]!, gid: m[2]! }))
    const local = /^#?gid=(\d+)/.exec(row.actualLink ?? '') // a link inside the same file: "#gid=123"
    if (local) found.push({ doc: '', gid: local[1]! })
    return found
  }
  for (const row of allRows) for (const l of gidsOf(row)) if (l.doc) docCount.set(l.doc, (docCount.get(l.doc) ?? 0) + 1)
  const docId = [...docCount].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''

  const links = new Map<string, GidLink>()
  const caseIdOf = new Map<Row, string>()
  for (const row of allRows) caseIdOf.set(row, uid())
  for (const row of allRows) {
    const named = [...row.actual.matchAll(SHEET_REF)].map((m) => `sheet${m[1]}`).filter((k) => sheetImages.has(k))
    for (const { doc, gid } of gidsOf(row)) {
      if (doc && doc !== docId) continue
      const l = links.get(gid) ?? { gid, sheet: '', how: 'none' as const, tcIds: [], caseIds: [] }
      // A link whose text is "Sheet 3" tells which tab this gid is.
      if (named.length === 1 && l.how !== 'named') Object.assign(l, { sheet: named[0], how: 'named' })
      if (!l.caseIds.includes(caseIdOf.get(row)!)) { l.caseIds.push(caseIdOf.get(row)!); l.tcIds.push(row.tcId.trim() || '(no id)') }
      links.set(gid, l)
    }
  }

  const baseSteps: Step[] = groups.map((g) => {
    const title = splitStepLabel(g.label)
    const presetId = available(g.preset ?? guessPreset(title, g.rows, g.apiUsed, flow))
    const apiLabel = presetById(presetId)?.apiLabel ?? ''
    const cases: TestCase[] = g.rows.map((row) => {
      const ev: string[] = []
      for (const m of row.actual.matchAll(SHEET_REF)) {
        const sheet = sheetImages.get(`sheet${m[1]}`)
        if (!sheet) { warnings.push(`${row.tcId || 'A test case'} points to Sheet ${m[1]}, which is not in the file.`); continue }
        used.add(`sheet${m[1]}`)
        for (const id of sheet.ids) if (!ev.includes(id)) ev.push(id)
      }
      return {
        id: caseIdOf.get(row)!, tcId: row.tcId.trim(), input: row.input.trim(), expected: row.expected.trim(),
        actual: ev.length ? stripSheetRefs(row.actual) : row.actual.trim(),
        status: toStatus(row.status), remarks: row.remarks.trim(), testType: toTestType(row.testType), evidence: ev,
      }
    })
    return { id: uid(), presetId, title: title || presetById(presetId)?.title || 'Step', apiUsed: apiLabel ? normalizeApiUsed(g.apiUsed, apiLabel) : g.apiUsed, cases }
  })

  // Links that only show a URL: suggest the screenshot sheets nothing else points to, in tab order.
  const sheets = [...sheetImages.values()]
  const taken = new Set([...used, ...[...links.values()].map((l) => l.sheet).filter(Boolean)])
  const free = sheets.filter((x) => x.ids.length && !taken.has(x.key))
  for (const l of links.values()) {
    if (l.sheet) continue
    const next = free.shift()
    if (next) Object.assign(l, { sheet: next.key, how: 'guessed' })
  }

  const base = {
    ticketNo: header['ticket no'] ?? header['ticket'] ?? '',
    client: header['client'] ?? '',
    interfaceName,
    flow,
    links: [...links.values()],
    sheets,
    baseSteps,
    allEvidence: evidence,
    baseWarnings: warnings,
  }
  return { ...base, ...applyLinks(base, Object.fromEntries(base.links.map((l) => [l.gid, l.sheet]))) }
}

/**
 * Attaches the screenshots of the chosen sheet to every case that links to it (gid → sheet key, '' = keep the link as text),
 * and works out which screenshots are left over.
 */
export function applyLinks(
  imp: Pick<ImportedSheet, 'links' | 'sheets' | 'baseSteps' | 'allEvidence' | 'baseWarnings'>,
  choice: Record<string, string>,
): Pick<ImportedSheet, 'steps' | 'evidence' | 'warnings'> {
  const steps = structuredClone(imp.baseSteps)
  const byKey = new Map(imp.sheets.map((x) => [x.key, x]))
  const used = new Set<string>()
  for (const st of steps) for (const c of st.cases) {
    for (const m of c.actual.matchAll(SHEET_REF)) used.add(`sheet${m[1]}`) // a plain "Sheet 3" left in mixed text
  }
  for (const s of imp.sheets) if (s.ids.length && steps.some((st) => st.cases.some((c) => s.ids.some((id) => c.evidence.includes(id))))) used.add(s.key)

  for (const l of imp.links) {
    const sheet = byKey.get(choice[l.gid] ?? '')
    if (!sheet) continue
    used.add(sheet.key)
    for (const st of steps) for (const c of st.cases) {
      if (!l.caseIds.includes(c.id)) continue
      for (const id of sheet.ids) if (!c.evidence.includes(id)) c.evidence.push(id)
      // The link becomes the screenshot sheet: drop the URL (the export adds its own link).
      c.actual = stripSheetRefs(c.actual.replace(GID_LINK, (u) => (u.includes(`gid=${l.gid}`) ? '' : u)))
    }
  }

  const warnings = [...imp.baseWarnings]
  for (const s of imp.sheets) {
    if (used.has(s.key)) {
      if (s.notes.length) warnings.push(`${s.name} also has text that is not carried over: “${s.notes.join(' / ').slice(0, 160)}”`)
    } else if (s.ids.length) {
      warnings.push(`${s.name} (${s.ids.length} screenshot${s.ids.length === 1 ? '' : 's'}) is not linked from any test case, so it was left out.`)
    }
  }
  const usedIds = new Set(steps.flatMap((s) => s.cases.flatMap((c) => c.evidence)))
  return { steps, evidence: imp.allEvidence.filter((e) => usedIds.has(e.id)), warnings }
}
