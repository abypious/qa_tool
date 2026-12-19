import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { buildSheet, COLUMNS, STATUS_COLORS } from './sheetModel.ts'
import { maskSecrets } from './mask.ts'
import { progress, sheetFileName, STATUSES, TEST_TYPES, type QaDoc, type Status } from './types.ts'
import type { Comment } from './comments.ts'

/** Writes the QA workbook in the team's current layout (Sheet1 = test cases, Sheet2.. = evidence). */

const FONT = 'Arial'
const medium = { style: 'medium' as const, color: { argb: 'FF000000' } }
const thin = { style: 'thin' as const, color: { argb: 'FF999999' } }
const box = { top: medium, left: medium, bottom: medium, right: medium }
const fill = (rgb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${rgb}` } })

/** First test-case row on Sheet1 (rows 1–6 are the header). */
const FIRST_ROW = 7
const ACTUAL_COL = 5
const BACK = '← back to Sheet1'

/**
 * A cell that links to another tab, for Google Sheets: there the links are set after the upload,
 * once Google has given each tab its id (gid). `text[from, from + length)` is the link.
 */
export interface SheetLink { sheet: string; row: number; col: number; text: string; from: number; length: number; to: string; toCell: string }

export function sheetLinks(doc: QaDoc): SheetLink[] {
  const model = buildSheet(doc)
  const out: SheetLink[] = []
  const rowOf = new Map<string, number>()
  model.rows.forEach((row, i) => {
    const r = FIRST_ROW + i
    if (!rowOf.has(row.caseId)) rowOf.set(row.caseId, r)
    if (!row.evidenceSheet) return
    const from = row.actual.lastIndexOf(row.evidenceSheet)
    out.push({ sheet: 'Sheet1', row: r, col: ACTUAL_COL, text: row.actual, from, length: row.evidenceSheet.length, to: row.evidenceSheet, toCell: 'A1' })
  })
  for (const ev of model.evidence) {
    const text = `${ev.title}   ${BACK}`
    out.push({ sheet: ev.name, row: 1, col: 1, text, from: text.length - BACK.length, length: BACK.length, to: 'Sheet1', toCell: `E${rowOf.get(ev.caseId) ?? FIRST_ROW}` })
  }
  return out
}

/**
 * Column A holds the header labels (14pt bold) and the step labels (bold): wide enough for the longest
 * of them on one line, never narrower than 22 (so short sheets look the same), never wider than 40.
 */
export function colAWidth(model: { header: [string, string][]; rows: { stepLabel?: string | null }[] }): number {
  const header = Math.max(0, ...model.header.map(([label]) => label.length * 1.45))
  const steps = Math.max(0, ...model.rows.map((r) => (r.stepLabel ?? '').length * 1.15))
  return Math.min(40, Math.max(22, Math.ceil(Math.max(header, steps) + 3)))
}

/**
 * forGoogle: no links between tabs in the file. Google's conversion turns those into bare "#gid=…" text;
 * instead the cells keep their plain text ("Sheet6", "← back to Sheet1") and the links are set after
 * the upload (drive.ts setTabLinks), when the tabs have their ids.
 */
export async function buildWorkbook(doc: QaDoc, opts: { forGoogle?: boolean; report?: ReportInfo } = {}): Promise<Blob> {
  const model = buildSheet(doc)
  const wb = new ExcelJS.Workbook()
  wb.creator = 'QA Tool'
  wb.created = new Date()
  // A report opens on its summary: the tab is added first, filled once Sheet1's rows are known.
  const summary = opts.report ? wb.addWorksheet('Summary', { views: [{ showGridLines: false }] }) : undefined

  const ws = wb.addWorksheet('Sheet1', { views: [{ state: 'frozen', ySplit: 6 }] })
  ws.columns = [colAWidth(model), 18, 34, 34, 60, 16, 34, 26, 14].map((width) => ({ width }))

  // Header block (rows 1-4)
  model.header.forEach(([label, value], i) => {
    const r = i + 1
    const a = ws.getCell(r, 1)
    a.value = label
    a.font = { name: FONT, size: 14, bold: true }
    a.fill = fill('B6D7A8')
    a.alignment = { vertical: 'top', wrapText: true }
    a.border = box
    ws.mergeCells(r, 2, r, 9)
    const b = ws.getCell(r, 2)
    b.value = label === 'Ticket No' && /^\d+$/.test(value.trim()) ? Number(value) : value
    b.font = { name: FONT, size: 14, bold: true }
    b.fill = fill('FFF2CC')
    b.alignment = { horizontal: 'left', vertical: 'top', wrapText: true }
    b.border = box
  })

  // Title row
  ws.mergeCells(5, 1, 5, 9)
  const title = ws.getCell(5, 1)
  title.value = 'TEST CASES'
  title.font = { name: FONT, size: 18, bold: true }
  title.fill = fill('6D9EEB')
  title.alignment = { horizontal: 'center', vertical: 'top' }
  title.border = box

  // Column headings
  COLUMNS.forEach((h, i) => {
    const c = ws.getCell(6, i + 1)
    c.value = h
    c.font = { name: FONT, bold: true }
    c.fill = fill('CFE2F3')
    c.alignment = { vertical: 'top', wrapText: true }
    c.border = box
  })

  // Test cases
  const first = FIRST_ROW
  model.rows.forEach((row, i) => {
    const r = first + i
    const values = [row.stepLabel ?? null, row.tcId, row.input, row.expected, row.actual, row.status, row.apiUsed ?? null, row.remarks, row.testType]
    values.forEach((v, ci) => {
      const c = ws.getCell(r, ci + 1)
      if (v !== null) c.value = v
      c.font = { name: FONT, bold: ci === 0 }
      c.alignment = { vertical: 'top', wrapText: true, horizontal: ci === 0 ? 'center' : undefined }
      c.border = { top: thin, left: thin, bottom: thin, right: thin }
    })
    if (row.evidenceSheet && !opts.forGoogle) {
      // Clicking the ACTUAL OUTPUT cell opens the case's screenshot sheet.
      const c = ws.getCell(r, 5)
      c.value = { text: row.actual, hyperlink: `#'${row.evidenceSheet}'!A1`, tooltip: `Open ${row.evidenceSheet}` }
      c.font = { name: FONT, color: { argb: 'FF1155CC' }, underline: true }
    }
    if (row.status) {
      const c = ws.getCell(r, 6)
      c.fill = fill(STATUS_COLORS[row.status].fill)
      c.font = { name: FONT, bold: true, color: { argb: `FF${STATUS_COLORS[row.status].text}` } }
    }
    if (row.stepSpan > 1) ws.mergeCells(r, 1, r + row.stepSpan - 1, 1)
    if (row.apiSpan > 1 && row.apiUsed) ws.mergeCells(r, 7, r + row.apiSpan - 1, 7)
  })

  const last = Math.max(first, first + model.rows.length - 1) + 10 // room for extra rows added in Sheets
  // One range per column (per-cell validations get squeezed into overlapping ranges by exceljs).
  const dv = (ws as unknown as { dataValidations: { add: (range: string, v: ExcelJS.DataValidation) => void } }).dataValidations
  dv.add(`F${first}:F${last}`, { type: 'list', allowBlank: true, formulae: [`"${STATUSES.join(',')}"`] })
  dv.add(`I${first}:I${last}`, { type: 'list', allowBlank: true, formulae: [`"${TEST_TYPES.join(',')}"`] })

  // Evidence sheets
  const rowOf = new Map(model.rows.map((row, i) => [row.caseId, first + i]))
  for (const ev of model.evidence) {
    const s = wb.addWorksheet(ev.name)
    s.getColumn(1).width = 160
    const head = s.getCell(1, 1)
    // The title links back to the test case row on Sheet1.
    if (opts.forGoogle) {
      head.value = `${ev.title}   ${BACK}`
      head.font = { name: FONT, bold: true, size: 12 }
    } else {
      head.value = { text: `${ev.title}   ${BACK}`, hyperlink: `#'Sheet1'!E${rowOf.get(ev.caseId) ?? first}`, tooltip: 'Back to the test case' }
      head.font = { name: FONT, bold: true, size: 12, color: { argb: 'FF1155CC' }, underline: true }
    }
    let row = 2 // 0-based anchor row for images
    for (const img of ev.images) {
      if (!img.dataUrl) continue // not downloaded: left out rather than failing the whole file
      const ext = img.dataUrl.startsWith('data:image/jpeg') ? 'jpeg' : 'png'
      const id = wb.addImage({ base64: img.dataUrl, extension: ext })
      const scale = Math.min(1, 1100 / img.width)
      const w = Math.round(img.width * scale)
      const h = Math.round(img.height * scale)
      s.addImage(id, { tl: { col: 0, row }, ext: { width: w, height: h } })
      row += Math.ceil(h / 20) + 2 // default row ≈ 20 px
    }
  }

  if (summary && opts.report) {
    writeSummary(summary, doc, model.rows.map((row, i) => ({ caseId: row.caseId, row: first + i })), opts.report)
    writeComments(wb.addWorksheet('Comments', { views: [{ state: 'frozen', ySplit: 1 }] }), opts.report.comments, rowOf)
  }

  const buf = await internalLinks(await wb.xlsx.writeBuffer() as ArrayBuffer)
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

/**
 * exceljs writes links to other sheets both as a location and as an "external" relationship ("#'Sheet2'!A1"),
 * which Google Sheets may open as a broken URL. Rewrite them as plain in-workbook links: location="'Sheet2'!A1".
 */
async function internalLinks(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const zip = await JSZip.loadAsync(buf)
  for (const path of Object.keys(zip.files).filter((f) => /^xl\/worksheets\/sheet\d+\.xml$/.test(f))) {
    const relsPath = path.replace('worksheets/', 'worksheets/_rels/') + '.rels'
    const rels = await zip.file(relsPath)?.async('string')
    if (!rels) continue
    const internal = new Set<string>()
    const keptRels = rels.replace(/<Relationship [^>]*?Id="(rId\d+)"[^>]*?Target="#[^"]*"[^>]*?\/>/g, (_m, id: string) => { internal.add(id); return '' })
    if (!internal.size) continue
    let xml = await zip.file(path)!.async('string')
    xml = xml.replace(/<hyperlink ([^>]*?)\/>/g, (m, attrs: string) => {
      const id = /r:id="(rId\d+)"/.exec(attrs)?.[1]
      if (!id || !internal.has(id)) return m
      return `<hyperlink ${attrs.replace(/\s*r:id="rId\d+"/, '').replace(/location="#/, 'location="')}/>`
    })
    zip.file(path, xml)
    zip.file(relsPath, keptRels)
  }
  return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' })
}

export function downloadBlob(blob: Blob, fileName: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = fileName
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

/** What a report adds to the shared workbook: the comments on the sheet, and who made it. */
export interface ReportInfo { comments: Comment[]; by: string; at?: Date }

/** The detailed report: Summary tab, the sheet as shared (Sheet1 + screenshot tabs), and a Comments tab. */
export const buildReport = (doc: QaDoc, report: ReportInfo) => buildWorkbook(doc, { report })

export const reportFileName = (doc: QaDoc) => `${sheetFileName(doc)}_Report.xlsx`

const STATUS_LABEL: Record<Status, string> = { Passed: 'Passed', 'Partially passed': 'Partially passed', Failed: 'Failed', '': 'Not tested yet' }
const dateTime = (d: Date | string) => new Date(d).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const link = (text: string, row: number | undefined) => (row ? { text, hyperlink: `#'Sheet1'!B${row}`, tooltip: 'Open the test case on Sheet1' } : text)
const linkFont = { name: FONT, color: { argb: 'FF1155CC' }, underline: true }

function heading(ws: ExcelJS.Worksheet, r: number, text: string) {
  ws.mergeCells(r, 1, r, 7)
  const c = ws.getCell(r, 1)
  c.value = text
  c.font = { name: FONT, size: 13, bold: true, color: { argb: 'FF1F3864' } }
  c.border = { bottom: { style: 'medium', color: { argb: 'FF6D9EEB' } } }
}

function tableHead(ws: ExcelJS.Worksheet, r: number, labels: string[]) {
  labels.forEach((label, i) => {
    const c = ws.getCell(r, i + 1)
    c.value = label
    c.font = { name: FONT, bold: true }
    c.fill = fill('CFE2F3')
    c.alignment = { vertical: 'top', wrapText: true }
    c.border = { top: thin, left: thin, bottom: thin, right: thin }
  })
}

function tableRow(ws: ExcelJS.Worksheet, r: number, values: (ExcelJS.CellValue)[]) {
  values.forEach((v, i) => {
    const c = ws.getCell(r, i + 1)
    c.value = v
    c.font = typeof v === 'object' && v && 'hyperlink' in v ? linkFont : { name: FONT }
    c.alignment = { vertical: 'top', wrapText: true }
    c.border = { top: thin, left: thin, bottom: thin, right: thin }
  })
}

function statusCell(ws: ExcelJS.Worksheet, r: number, col: number, status: Status) {
  if (!status) return
  const c = ws.getCell(r, col)
  c.fill = fill(STATUS_COLORS[status].fill)
  c.font = { name: FONT, bold: true, color: { argb: `FF${STATUS_COLORS[status].text}` } }
}

function writeSummary(ws: ExcelJS.Worksheet, doc: QaDoc, rows: { caseId: string; row: number }[], report: ReportInfo) {
  ws.columns = [26, 16, 30, 16, 40, 40, 40].map((width) => ({ width }))
  ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 } }
  ws.getRow(1).height = 32
  const rowOf = new Map<string, number>()
  for (const x of rows) if (!rowOf.has(x.caseId)) rowOf.set(x.caseId, x.row)
  const p = progress(doc)
  const pct = (n: number) => (p.total ? n / p.total : 0)

  ws.mergeCells(1, 1, 1, 7)
  const t = ws.getCell(1, 1)
  t.value = 'QA test report'
  t.font = { name: FONT, size: 20, bold: true, color: { argb: 'FF1F3864' } }
  ws.mergeCells(2, 1, 2, 7)
  ws.getCell(2, 1).value = sheetFileName(doc)
  ws.getCell(2, 1).font = { name: FONT, size: 11, color: { argb: 'FF5F6368' } }

  let r = 4
  heading(ws, r++, 'Details')
  const details: [string, string][] = [
    ['Client', doc.client],
    ['Interface', doc.interfaceName],
    ['Flow', doc.flow],
    ['Ticket No', doc.ticketNo],
    ['Test date', doc.date],
    ['Sheet last updated', dateTime(doc.updatedAt)],
    ['Report downloaded', `${dateTime(report.at ?? new Date())} by ${report.by}`],
  ]
  for (const [label, value] of details) {
    ws.getCell(r, 1).value = label
    ws.getCell(r, 1).font = { name: FONT, bold: true }
    ws.mergeCells(r, 2, r, 7)
    ws.getCell(r, 2).value = value || '—'
    ws.getCell(r, 2).font = { name: FONT }
    r++
  }

  r++
  heading(ws, r++, 'Results')
  tableHead(ws, r++, ['Result', 'Test cases', 'Share'])
  const results: [string, number, Status][] = [['Passed', p.passed, 'Passed'], ['Partially passed', p.partial, 'Partially passed'], ['Failed', p.failed, 'Failed'], ['Not tested yet', p.open, '']]
  for (const [label, n, status] of results) {
    tableRow(ws, r, [label, n, pct(n)])
    ws.getCell(r, 3).numFmt = '0%'
    statusCell(ws, r, 1, status)
    r++
  }
  tableRow(ws, r, ['Total', p.total, p.total ? 1 : 0])
  ws.getCell(r, 3).numFmt = '0%'
  for (let c = 1; c <= 3; c++) ws.getCell(r, c).font = { name: FONT, bold: true }
  r += 2

  heading(ws, r++, 'By step')
  tableHead(ws, r++, ['Step', 'Test cases', 'Passed', 'Partially passed', 'Failed', 'Not tested yet'])
  doc.steps.forEach((s, i) => {
    if (!s.cases.length) return
    const n = (st: Status) => s.cases.filter((c) => c.status === st).length
    tableRow(ws, r, [link(`${i + 1}. ${s.title}`, rowOf.get(s.cases[0]!.id)), s.cases.length, n('Passed'), n('Partially passed'), n('Failed'), n('')])
    r++
  })
  r++

  const attention = doc.steps.flatMap((s) => s.cases.filter((c) => c.status === 'Failed' || c.status === 'Partially passed').map((c) => ({ s, c })))
  heading(ws, r++, `Failed and partially passed (${attention.length})`)
  if (!attention.length) {
    ws.getCell(r, 1).value = p.open ? 'None so far.' : 'None: every test case passed.'
    ws.getCell(r++, 1).font = { name: FONT, italic: true }
  } else {
    tableHead(ws, r++, ['Test case', 'Status', 'Step', 'Input', 'Expected output', 'Actual output', 'Remarks'])
    for (const { s, c } of attention) {
      tableRow(ws, r, [link(c.tcId || '(no ID)', rowOf.get(c.id)), STATUS_LABEL[c.status], s.title, maskSecrets(c.input), maskSecrets(c.expected), maskSecrets(c.actual), maskSecrets(c.remarks)])
      statusCell(ws, r, 2, c.status)
      r++
    }
  }
  r++

  const open = report.comments.filter((c) => !c.resolved).length
  heading(ws, r++, 'Review comments')
  ws.getCell(r, 1).value = report.comments.length
    ? `${report.comments.length} comment${report.comments.length === 1 ? '' : 's'}: ${open} open, ${report.comments.length - open} resolved (see the Comments tab)`
    : 'No comments.'
  ws.getCell(r, 1).font = { name: FONT }
  r += 2

  ws.mergeCells(r, 1, r, 7)
  ws.getCell(r, 1).value = 'Test case details are on Sheet1; screenshots are on the tabs after it. Passwords, tokens and connection details are hidden.'
  ws.getCell(r, 1).font = { name: FONT, italic: true, color: { argb: 'FF5F6368' } }
}

function writeComments(ws: ExcelJS.Worksheet, comments: Comment[], rowOf: Map<string, number>) {
  ws.columns = [18, 60, 22, 20, 26, 70].map((width) => ({ width }))
  ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
  tableHead(ws, 1, ['Test case', 'Comment', 'By', 'When', 'Status', 'Replies'])
  const sorted = [...comments].sort((a, b) => a.at.localeCompare(b.at))
  sorted.forEach((c, i) => {
    const r = i + 2
    const replies = c.replies.map((x) => `${x.byName} (${dateTime(x.at)}): ${x.text}`).join('\n\n')
    tableRow(ws, r, [
      c.caseId ? link(c.tcId || '(no ID)', rowOf.get(c.caseId)) : 'Whole sheet',
      c.text,
      c.byName,
      dateTime(c.at),
      c.resolved ? `Resolved by ${c.resolved.byName}, ${dateTime(c.resolved.at)}` : 'Open',
      replies || '—',
    ])
    if (!c.resolved) ws.getCell(r, 5).font = { name: FONT, bold: true, color: { argb: 'FFA50E0E' } }
  })
  if (!sorted.length) ws.getCell(2, 1).value = 'No comments on this sheet.'
}
