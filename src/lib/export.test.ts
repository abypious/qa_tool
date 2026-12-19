import { writeFileSync } from 'node:fs'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'
import { expect, it } from 'vitest'
import { detectInterface } from './detect.ts'
import { buildReport, buildWorkbook, colAWidth, reportFileName, sheetLinks } from './exportXlsx.ts'
import { setTabLinks } from './drive.ts'
import { stepFromPreset } from './library.ts'
import { buildSheet } from './sheetModel.ts'
import { shareEvidence, SHEET_REF_CELL } from './docOps.ts'
import { applyLinks, guessPreset, importQaWorkbook, splitChecks, splitStepLabel, stripSheetRefs, toStatus } from './importXlsx.ts'
import type { QaDoc } from './types.ts'

// 1×1 PNG
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function sampleDoc(): QaDoc {
  const d = detectInterface('Calls_Report_10833_To_StoneCrest_DataLake_File_Dev')
  const steps = d.presets.map((p) => stepFromPreset(p))
  const token = steps[0]!
  token.cases[0]!.actual = '{"Result":"true","Token":"realtoken123","user_id":"1371556"}'
  token.cases[0]!.status = 'Passed'
  token.cases[1]!.status = 'Failed'
  const file = steps.find((s) => s.presetId === 'file-write')!
  file.apiUsed = 'sftp_bigdata-user|Secret99|203.0.113.10|22|/NONPROD/staging/Calls|New|Processed|InProcess'
  file.cases[0]!.evidence = ['ev1']
  file.cases[0]!.status = 'Passed'
  return {
    id: 'x', ticketNo: '86326', client: 'STCR_Stone Crest', interfaceName: 'Calls_Report_10833_To_StoneCrest_DataLake_File_Dev', flow: d.flow, date: '10-12-2026',
    ticketNotes: '', steps, evidence: [{ id: 'ev1', name: 'sftp.png', dataUrl: PNG, width: 1, height: 1 }], createdAt: '', updatedAt: '',
  }
}

it('builds the sheet model like the existing QA sheets', () => {
  const m = buildSheet(sampleDoc())
  expect(m.header[2]).toEqual(['Flow', 'API to File'])
  // token(2) + report(3) + s3(2) + file(7) + job(1)
  expect(m.rows).toHaveLength(15)
  expect(m.rows[0]!.stepLabel).toBe('1\n\nToken')
  expect(m.rows[0]!.stepSpan).toBe(2)
  expect(m.rows[14]!.stepLabel).toBe('Job') // checks have no number
  expect(m.rows[0]!.actual).toContain('"Token":"********"')
  expect(m.evidence).toHaveLength(1)
  expect(m.evidence[0]!.name).toBe('Sheet2')
  const fileRow = m.rows.find((r) => r.apiUsed?.includes('203.0.113'))!
  expect(fileRow.apiUsed).not.toContain('Secret99')
})

it('writes an .xlsx with merges, dropdowns, masking and an evidence sheet', async () => {
  const blob = await buildWorkbook(sampleDoc())
  const buf = Buffer.from(await blob.arrayBuffer())
  if (process.env.QA_SAMPLE_OUT) writeFileSync(process.env.QA_SAMPLE_OUT, buf)

  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await blob.arrayBuffer())
  expect(wb.worksheets.map((w) => w.name)).toEqual(['Sheet1', 'Sheet2'])
  const ws = wb.getWorksheet('Sheet1')!
  expect(ws.getCell('A1').value).toBe('Client')
  expect(ws.getCell('B4').value).toBe(86326) // plain ticket number; the Redmine link is only in the tool
  expect(ws.getCell('A5').value).toBe('TEST CASES')
  expect(ws.getCell('B7').value).toBe('TC_BZ_API_001')
  expect(ws.getCell('F7').value).toBe('Passed')
  expect(ws.getCell('F7').dataValidation?.formulae?.[0]).toContain('Partially passed')
  expect(ws.getCell('F30').dataValidation?.formulae?.[0]).toContain('Passed')
  expect(ws.getCell('A8').isMerged).toBe(true)
  expect(String(ws.getCell('E7').value)).not.toContain('realtoken123')
  expect(wb.getWorksheet('Sheet2')!.getImages()).toHaveLength(1)

  // The case with a screenshot links to its sheet, and the sheet links back (plain in-workbook links, no external URL).
  const zip = await JSZip.loadAsync(buf)
  const s1 = await zip.file('xl/worksheets/sheet1.xml')!.async('string')
  const s2 = await zip.file('xl/worksheets/sheet2.xml')!.async('string')
  expect(s1).toMatch(/<hyperlink ref="E\d+" tooltip="Open Sheet2" location="&apos;Sheet2&apos;!A1"\/>/)
  expect(s2).toMatch(/<hyperlink ref="A1" tooltip="Back to the test case" location="&apos;Sheet1&apos;!E\d+"\/>/)
  const rels = await zip.file('xl/worksheets/_rels/sheet1.xml.rels')?.async('string') ?? ''
  expect(rels).not.toContain('hyperlink') // sheet links stay inside the file, and no ticket link in the sheet
  expect(String((ws.getCell(s1.match(/ref="(E\d+)"/)![1]!).value as { text?: string }).text ?? ws.getCell(s1.match(/ref="(E\d+)"/)![1]!).value)).toContain('Sheet2')
})

it('reads an exported sheet back: same steps, cases, results and screenshots', async () => {
  const doc = sampleDoc()
  const blob = await buildWorkbook(doc)
  const back = await importQaWorkbook(await blob.arrayBuffer(), 'STCD_Calls_Report_10833_To_StoneCrest_DataLake_File_Dev_10-12-2026.xlsx')
  expect(back).toMatchObject({ ticketNo: '86326', client: 'STCR_Stone Crest', interfaceName: doc.interfaceName, flow: 'API to File' })
  expect(back.steps.map((s) => s.presetId)).toEqual(doc.steps.filter((s) => s.cases.length).map((s) => s.presetId))
  expect(back.steps.map((s) => s.title)).toEqual(doc.steps.filter((s) => s.cases.length).map((s) => s.title))
  expect(back.steps.flatMap((s) => s.cases.map((c) => [c.tcId, c.input, c.expected, c.status, c.testType])))
    .toEqual(doc.steps.flatMap((s) => s.cases.map((c) => [c.tcId, c.input, c.expected, c.status, c.testType])))
  const file = back.steps.find((s) => s.presetId === 'file-write')!
  expect(file.apiUsed).toContain('Username: sftp_bigdata-user')
  expect(file.apiUsed).not.toContain('Secret99')
  // the "Sheet2" link turns back into the screenshot on that case
  expect(file.cases[0]!.actual).toBe('')
  expect(file.cases[0]!.evidence).toHaveLength(1)
  expect(back.evidence).toHaveLength(1)
  expect(back.evidence[0]).toMatchObject({ width: 1, height: 1 })
  expect(back.warnings).toEqual([])
})

it('guesses steps and cleans sheet references from older sheets', () => {
  expect(guessPreset('', [{ tcId: 'TC_API_003', input: 'Valid token is given to API', expected: '' }], 'https://reports.bizom.in/reports/emailReport/1')).toBe('bizom-report')
  expect(guessPreset('', [{ tcId: 'TC_SFTP_001', input: 'Correct Host', expected: '' }], '', 'API to File')).toBe('file-write')
  expect(guessPreset('File read', [], 'a|b|host|22|/p')).toBe('file-read')
  expect(guessPreset('Client Token', [], 'https://x.in/oauth')).toBe('client-token')
  expect(guessPreset('Get_API', [], 'https://api-ing.example.net/bizom/items')).toBe('client-get')
  expect(guessPreset('GET_API', [], '<#setting x="y">https://api.bizom.in/users/get?x=1')).toBe('bizom-get')
  expect(splitStepLabel('2\n\nFile read')).toBe('File read')
  expect(splitStepLabel('1')).toBe('')
  expect(stripSheetRefs('Sheet 3')).toBe('')
  expect(stripSheetRefs('{"ok":true}\n\n(see Sheet4)')).toBe('{"ok":true}')
  expect(stripSheetRefs('Only token step ran, refer Sheet 2')).toBe('Only token step ran,')
  expect(toStatus('partially Passed')).toBe('Partially passed')
})

it('turns links to Google Sheet tabs (…/edit?gid=…) into the screenshots of that tab', async () => {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Sheet1')
  ws.addRows([['Client', 'C'], ['Interface', 'X_File_To_Bizom_API_Dev'], ['Flow', 'File to API'], ['Ticket No', '1'],
    ['STEP NO', 'TEST CASE ID', 'INPUT', 'EXPECTED OUTPUT', 'ACTUAL OUTPUT', 'STATUS', 'API USED', 'REMARKS', 'Test type']])
  const url = (gid: number, doc = 'DOC1') => `https://docs.google.com/spreadsheets/d/${doc}/edit?gid=${gid}#gid=${gid}`
  const rows: [string, ExcelJS.CellValue][] = [
    ['TC_1', { text: 'Sheet 3', hyperlink: url(111) }], // text names the tab: gid 111 = Sheet3
    ['TC_2', url(222)], // only the URL: guessed as the free tab (Sheet2)
    ['TC_3', { text: 'see screenshot', hyperlink: url(111) }], // same tab as TC_1
    ['TC_4', `Mapping sheet ${url(5, 'OTHER')}`], // another spreadsheet: kept as it is
    ['TC_5', { text: 'proof', hyperlink: '#gid=222' }], // in-file link form
  ]
  rows.forEach(([id, actual], i) => { const r = ws.getRow(6 + i); r.values = ['1\n\nFile read', id, 'in', 'out', null, 'Passed', 'a|b|h|22|/p', '', 'Positive']; r.getCell(5).value = actual })
  const png = wb.addImage({ base64: PNG, extension: 'png' })
  for (const n of ['Sheet2', 'Sheet3']) wb.addWorksheet(n).addImage(png, { tl: { col: 0, row: 1 }, ext: { width: 1, height: 1 } })

  const imp = await importQaWorkbook((await wb.xlsx.writeBuffer()) as ArrayBuffer)
  const byGid = Object.fromEntries(imp.links.map((l) => [l.gid, l]))
  expect(byGid['111']).toMatchObject({ sheet: 'sheet3', how: 'named', tcIds: ['TC_1', 'TC_3'] })
  expect(byGid['222']).toMatchObject({ sheet: 'sheet2', how: 'guessed', tcIds: ['TC_2', 'TC_5'] })
  expect(byGid['5']).toBeUndefined()
  const cases = imp.steps[0]!.cases
  const sheetOf = (i: number) => cases[i]!.evidence.map((id) => imp.allEvidence.find((e) => e.id === id)!.name)
  expect(sheetOf(0)).toEqual(['Sheet3-1.png'])
  expect(sheetOf(1)).toEqual(['Sheet2-1.png'])
  expect(cases[1]!.actual).toBe('') // the bare URL is replaced by the screenshot link
  expect(sheetOf(2)).toEqual(['Sheet3-1.png'])
  expect(cases[2]!.actual).toBe('see screenshot')
  expect(cases[3]!.actual).toContain('/d/OTHER/')
  expect(sheetOf(4)).toEqual(['Sheet2-1.png'])
  expect(imp.warnings).toEqual([])

  // The user says gid 222 is not a screenshot: the URL stays and Sheet2 is reported as left over.
  const redo = applyLinks(imp, { '111': 'sheet3', '222': '' })
  expect(redo.steps[0]!.cases[1]!.actual).toContain('gid=222')
  expect(redo.steps[0]!.cases[1]!.evidence).toEqual([])
  expect(redo.warnings.join()).toContain('Sheet2 (1 screenshot) is not linked')
})

it('describes the links between tabs, with only the tab name as the link', () => {
  const doc = sampleDoc()
  const file = doc.steps.find((s) => s.presetId === 'file-write')!
  doc.evidence.push({ id: 'ev2', name: 'other.png', dataUrl: doc.evidence[0]!.dataUrl, width: 1, height: 1 })
  file.cases[1]!.evidence = ['ev2']
  file.cases[1]!.actual = 'Connection refused'
  const links = sheetLinks(doc)
  const main = links.filter((l) => l.sheet === 'Sheet1')
  expect(main.map((l) => [l.text, l.text.slice(l.from, l.from + l.length), l.to])).toEqual([
    ['Sheet2', 'Sheet2', 'Sheet2'],
    ['Connection refused\n\n(see Sheet3)', 'Sheet3', 'Sheet3'],
  ])
  const back = links.find((l) => l.sheet === 'Sheet2')!
  expect(back.text.slice(back.from)).toBe('← back to Sheet1')
  expect(back.to).toBe('Sheet1')
  expect(back.toCell).toBe(`E${main[0]!.row}`)
})

it('sets those links in Google Sheets once the tabs have their ids', async () => {
  const doc = sampleDoc()
  const calls: { url: string; body?: { requests: { updateCells: { range: { sheetId: number; startRowIndex: number }; rows: { values: { userEnteredValue: { stringValue: string }; textFormatRuns: { startIndex: number; format: { link?: { uri: string } } }[] }[] }[] } }[] } }[] = []
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (url.includes('?fields=')) return new Response(JSON.stringify({ sheets: [{ properties: { sheetId: 0, title: 'Sheet1' } }, { properties: { sheetId: 555, title: 'Sheet2' } }] }))
    return new Response('{}')
  }) as typeof fetch
  try {
    expect(await setTabLinks('DOC', sheetLinks(doc), 'tok')).toBeUndefined()
  } finally {
    globalThis.fetch = realFetch
  }
  const reqs = calls[1]!.body!.requests.map((r) => r.updateCells)
  const toTab = reqs.find((r) => r.range.sheetId === 0)!
  expect(toTab.rows[0]!.values[0]!.userEnteredValue.stringValue).toBe('Sheet2')
  expect(toTab.rows[0]!.values[0]!.textFormatRuns[0]!.format.link!.uri).toBe('https://docs.google.com/spreadsheets/d/DOC/edit?gid=555#gid=555')
  const backReq = reqs.find((r) => r.range.sheetId === 555)!
  expect(backReq.range.startRowIndex).toBe(0)
  const runs = backReq.rows[0]!.values[0]!.textFormatRuns
  expect(runs[0]!.format.link).toBeUndefined() // the title is plain text
  expect(runs[1]!.format.link!.uri).toMatch(/gid=0#gid=0&range=E\d+$/)
})

it('explains a Google Sheets API that is not turned on', async () => {
  const realFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response('{"error":{"message":"Google Sheets API has not been used in project 123456789 before or it is disabled"}}', { status: 403 })) as unknown as typeof fetch
  try {
    expect(await setTabLinks('DOC', sheetLinks(sampleDoc()), 'tok')).toMatch(/“Google Sheets API” is off for Google Cloud project 123456789\. Turn it on at .*project=123456789/)
  } finally {
    globalThis.fetch = realFetch
  }
})

it('uploads to Google without links between tabs, and column A fits its labels', async () => {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await (await buildWorkbook(sampleDoc(), { forGoogle: true })).arrayBuffer())
  const ws = wb.getWorksheet('Sheet1')!
  const cells: unknown[] = []
  wb.worksheets.forEach((s) => s.eachRow((r) => r.eachCell((c) => cells.push(c.value))))
  expect(cells.some((v) => typeof v === 'object' && v !== null && 'hyperlink' in v)).toBe(false)
  expect(String(wb.getWorksheet('Sheet2')!.getCell('A1').value)).toContain('← back to Sheet1')
  expect(ws.getColumn(1).width).toBeGreaterThanOrEqual(22)
  expect(colAWidth({ header: [['Interface Name', '']], rows: [{ stepLabel: 'Bizom_Report_S3_Read' }] })).toBeGreaterThanOrEqual(24)
  expect(colAWidth({ header: [], rows: [{ stepLabel: 'x'.repeat(80) }] })).toBe(40)
})

it('gives test cases with the same screenshots one shared evidence sheet', () => {
  const doc = sampleDoc()
  const file = doc.steps.find((s) => s.presetId === 'file-write')!
  file.cases[1]!.evidence = ['ev1'] // the same screenshot is evidence for a second test case
  const m = buildSheet(doc)
  expect(m.evidence).toHaveLength(1)
  expect(m.evidence[0]!.caseIds).toEqual([file.cases[0]!.id, file.cases[1]!.id])
  expect(m.evidence[0]!.title.startsWith(`${file.cases[0]!.tcId}, ${file.cases[1]!.tcId} — `)).toBe(true)
  expect(m.rows.filter((r) => r.evidenceSheet === 'Sheet2')).toHaveLength(2)
})

it('pasting "see Sheet2" into ACTUAL OUTPUT shares that sheet\'s screenshots', () => {
  const doc = sampleDoc()
  const file = doc.steps.find((s) => s.presetId === 'file-write')!
  const ref = buildSheet(doc).rows.find((r) => r.caseId === file.cases[0]!.id)!.actual
  const m = SHEET_REF_CELL.exec(ref)!
  const shared = shareEvidence(doc, file.cases[2]!.id, buildSheet(doc).evidence[0]!.images.map((x) => x.id), (m[1] ?? '').trim())
  const model = buildSheet(shared)
  expect(model.evidence).toHaveLength(1)
  expect(model.rows.filter((r) => r.evidenceSheet === 'Sheet2').map((r) => r.caseId)).toEqual([file.cases[0]!.id, file.cases[2]!.id])
  expect(SHEET_REF_CELL.exec('Sheet3')?.[3]).toBe('Sheet3')
  expect(SHEET_REF_CELL.test('plain text')).toBe(false)
})

it('takes mapping and job-settings test cases typed under the last step into steps of their own', () => {
  const row = (tcId: string, input = '') => ({ tcId, input, expected: '', step: '', actual: '', status: '', apiUsed: '', remarks: '', testType: '' })
  const groups = [
    { label: 'Get_API', apiUsed: 'https://x', rows: [row('TC_API_003')] },
    { label: 'Post_API', apiUsed: 'https://y', rows: [row('TC_API_007'), row('TC_MAP_001'), row('TC_JOB_001'), row('', 'Mandatory job settings are added')] },
    { label: 'Mapping', apiUsed: '', rows: [row('TC_MAP_002')] },
  ]
  splitChecks(groups)
  expect(groups.map((g) => [g.label, (g as { preset?: string }).preset ?? '', g.rows.map((r) => r.tcId || '-').join(',')])).toEqual([
    ['Get_API', '', 'TC_API_003'],
    ['Post_API', '', 'TC_API_007'],
    ['', 'mapping', 'TC_MAP_001'],
    ['', 'job', 'TC_JOB_001,-'],
    ['Mapping', '', 'TC_MAP_002'],
  ])
  expect(groups[1]!.apiUsed).toBe('https://y') // API USED stays with its step
})

it('uploads a sheet whose mapping and job rows are inside the last step as separate steps', async () => {
  const doc = sampleDoc()
  // Like the uploaded sheets: no check steps of their own, the check rows typed under the last real step.
  doc.steps = doc.steps.filter((s) => s.cases.length && !['mapping', 'job', 'subloop', 'requirement'].includes(s.presetId))
  const last = doc.steps.at(-1)!
  last.cases.push(
    { id: 'm1', tcId: 'TC_MAP_001', input: '', expected: 'Mapping is done correctly', actual: '', status: 'Passed', remarks: '', testType: 'Validation', evidence: [] },
    { id: 'j1', tcId: 'TC_JOB_001', input: 'Mandatory job settings are added', expected: '', actual: '', status: 'Passed', remarks: '', testType: 'Validation', evidence: [] },
  )
  const imp = await importQaWorkbook(await (await buildWorkbook(doc)).arrayBuffer(), 'STCD_X_Dev_01-01-2026.xlsx')
  const tail = imp.steps.slice(-3)
  expect(tail.map((s) => [s.presetId, s.cases.map((c) => c.tcId)])).toEqual([
    [tail[0]!.presetId, last.cases.slice(0, -2).map((c) => c.tcId)],
    ['mapping', ['TC_MAP_001']],
    ['job', ['TC_JOB_001']],
  ])
})

it('builds the reviewer report: summary first, the shared sheet, then comments', async () => {
  const doc = { ...sampleDoc(), client: 'Demo Client', interfaceName: 'Orders_Demo_To_Bizom_File_Dev', evidence: [...sampleDoc().evidence, { id: 'ev2', name: 'not-loaded.png', dataUrl: '', file: 'x.png', width: 1, height: 1 }] }
  doc.steps[0]!.cases[1]!.remarks = 'Sent {"password":"abc123secret"} and was refused'
  doc.steps[1]!.cases[0]!.evidence = ['ev2'] // a screenshot that never loaded: left out, not an error
  const tc = doc.steps[0]!.cases[1]!
  const comments = [
    { id: 'c1', sheetId: 'x', sheetName: '', client: '', caseId: tc.id, tcId: tc.tcId, text: 'Why did this fail?', by: 'r@x.test', byName: 'Rita', reviewer: true, at: '2026-12-01T10:00:00Z', replies: [{ id: 'r1', by: 't@x.test', byName: 'Tom', reviewer: false, at: '2026-12-01T11:00:00Z', text: 'Fixed in the next run' }], resolved: null },
    { id: 'c2', sheetId: 'x', sheetName: '', client: '', caseId: '', tcId: '', text: 'Looks good overall', by: 'r@x.test', byName: 'Rita', reviewer: true, at: '2026-12-02T10:00:00Z', replies: [], resolved: { by: 't@x.test', byName: 'Tom', at: '2026-12-03T10:00:00Z' } },
  ]
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await (await buildReport(doc, { comments, by: 'Rita' })).arrayBuffer())
  const names = wb.worksheets.map((w) => w.name)
  expect(names[0]).toBe('Summary')
  expect(names[1]).toBe('Sheet1')
  expect(names.at(-1)).toBe('Comments')

  const text = (ws: ExcelJS.Worksheet) => { const out: string[] = []; ws.eachRow((r) => r.eachCell((c) => out.push(String(typeof c.value === 'object' && c.value && 'text' in c.value ? c.value.text : c.value)))); return out.join(' | ') }
  const sum = text(wb.getWorksheet('Summary')!)
  expect(sum).toContain('Demo Client')
  expect(sum).toContain('by Rita')
  expect(sum).toContain(`Failed and partially passed (1)`)
  expect(sum).toContain(tc.tcId)
  expect(sum).toContain('2 comments: 1 open, 1 resolved')
  expect(sum).not.toContain('abc123secret')
  const com = text(wb.getWorksheet('Comments')!)
  expect(com).toContain('Why did this fail?')
  expect(com).toContain('Tom (')
  expect(com).toContain('Whole sheet')
  expect(com).toContain('Resolved by Tom')
  expect(reportFileName(doc)).toBe('STCD_Orders_Demo_To_Bizom_File_Dev_10-12-2026_Report.xlsx')
})
