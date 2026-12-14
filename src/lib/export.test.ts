import { writeFileSync } from 'node:fs'
import ExcelJS from 'exceljs'
import { expect, it } from 'vitest'
import { detectInterface } from './detect.ts'
import { buildWorkbook } from './exportXlsx.ts'
import { stepFromPreset } from './library.ts'
import { buildSheet } from './sheetModel.ts'
import type { QaDoc } from './types.ts'

// 1×1 PNG
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

function sampleDoc(): QaDoc {
  const d = detectInterface('Calls_Report_19833_To_UltraTech_DataLake_File_Dev')
  const steps = d.presets.map((p) => stepFromPreset(p))
  const token = steps[0]!
  token.cases[0]!.actual = '{"Result":"true","Token":"realtoken123","user_id":"1371556"}'
  token.cases[0]!.status = 'Passed'
  token.cases[1]!.status = 'Failed'
  const file = steps.find((s) => s.presetId === 'file-write')!
  file.apiUsed = 'sftp_bizom-datalake|Secret99|103.68.199.39|22|/NONPROD/staging/Calls|New|Processed|InProcess'
  file.cases[0]!.evidence = ['ev1']
  file.cases[0]!.status = 'Passed'
  return {
    id: 'x', ticketNo: '86326', client: 'UTCL_Ultra Tech', interfaceName: 'Calls_Report_19833_To_UltraTech_DataLake_File_Dev', flow: d.flow, date: '10-12-2026',
    ticketNotes: '', steps, evidence: [{ id: 'ev1', name: 'sftp.png', dataUrl: PNG, width: 1, height: 1 }], createdAt: '', updatedAt: '',
  }
}

it('builds the sheet model like the existing QA sheets', () => {
  const m = buildSheet(sampleDoc())
  expect(m.header[2]).toEqual(['Flow', 'API to File'])
  // token(2) + report(3) + s3(2) + file(6) + job(1)
  expect(m.rows).toHaveLength(14)
  expect(m.rows[0]!.stepLabel).toBe('1\n\nToken')
  expect(m.rows[0]!.stepSpan).toBe(2)
  expect(m.rows[13]!.stepLabel).toBe('Job') // checks have no number
  expect(m.rows[0]!.actual).toContain('"Token":"********"')
  expect(m.evidence).toHaveLength(1)
  expect(m.evidence[0]!.name).toBe('Sheet2')
  const fileRow = m.rows.find((r) => r.apiUsed?.includes('103.68'))!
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
  expect(ws.getCell('B4').value).toBe(86326)
  expect(ws.getCell('A5').value).toBe('TEST CASES')
  expect(ws.getCell('B7').value).toBe('TC_API_001')
  expect(ws.getCell('F7').value).toBe('Passed')
  expect(ws.getCell('F7').dataValidation?.formulae?.[0]).toContain('Partially passed')
  expect(ws.getCell('F30').dataValidation?.formulae?.[0]).toContain('Passed')
  expect(ws.getCell('A8').isMerged).toBe(true)
  expect(String(ws.getCell('E7').value)).not.toContain('realtoken123')
  expect(wb.getWorksheet('Sheet2')!.getImages()).toHaveLength(1)
})
