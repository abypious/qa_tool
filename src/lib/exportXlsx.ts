import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { buildSheet, COLUMNS, STATUS_COLORS } from './sheetModel.ts'
import { STATUSES, TEST_TYPES, type QaDoc } from './types.ts'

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
export async function buildWorkbook(doc: QaDoc, opts: { forGoogle?: boolean } = {}): Promise<Blob> {
  const model = buildSheet(doc)
  const wb = new ExcelJS.Workbook()
  wb.creator = 'QA Tool'
  wb.created = new Date()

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
      const ext = img.dataUrl.startsWith('data:image/jpeg') ? 'jpeg' : 'png'
      const id = wb.addImage({ base64: img.dataUrl, extension: ext })
      const scale = Math.min(1, 1100 / img.width)
      const w = Math.round(img.width * scale)
      const h = Math.round(img.height * scale)
      s.addImage(id, { tl: { col: 0, row }, ext: { width: w, height: h } })
      row += Math.ceil(h / 20) + 2 // default row ≈ 20 px
    }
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
