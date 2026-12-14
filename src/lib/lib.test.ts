import { describe as group, expect, it } from 'vitest'
import { describe, detectInterface } from './detect.ts'
import { maskSecrets } from './mask.ts'

group('detectInterface — names from the existing QA sheets', () => {
  const cases: [string, string, string[]][] = [
    ['Calls_Report_19833_To_UltraTech_DataLake_File_Dev', 'API to File', ['bizom-token', 'bizom-report', 'bizom-report-s3', 'file-write', 'job']],
    ['ActivityForm_Report_19841_To_UltraTech_DataLake_File_Dev', 'API to File', ['bizom-token', 'bizom-report', 'bizom-report-s3', 'file-write', 'job']],
    ['Customer_SOA_Amruthanjan_File_To_Bizom_API_Dev', 'File to API', ['bizom-token', 'file-read', 'bizom-post', 'mapping', 'job']],
    ['SecondarySale_RoyalCanin_File_To_Bizom_API_Dev', 'File to API', ['bizom-token', 'file-read', 'bizom-post', 'mapping', 'job']],
    ['Product_Master_Navbharat_API_To_Bizom_API_Dev', 'API to API', ['bizom-token', 'client-get', 'bizom-post', 'mapping', 'job']],
    ['Product_Master_ManKind_Prime_API_To_Bizom_API_Prod', 'API to API', ['bizom-token', 'client-get', 'bizom-post', 'mapping', 'job']],
    ['Attendance_Bizom_API_To_File_Dev', 'API to File', ['bizom-token', 'bizom-get', 'file-write', 'mapping', 'job']],
  ]
  for (const [name, flow, presets] of cases) {
    it(name, () => {
      const d = detectInterface(name)
      expect(d.ok).toBe(true)
      expect(d.flow).toBe(flow)
      expect(d.presets).toEqual(presets)
    })
  }

  it('reads the report id and environment', () => {
    const d = detectInterface('STCD_Orders_Report_19823_To_UltraTech_DataLake_File_Dev_11-12-2026.xlsx'.replace(/_\d{2}-\d{2}-\d{4}\.xlsx$/, ''))
    expect(d.reportId).toBe('19823')
    expect(d.env).toBe('Dev')
    expect(describe(d)).toBe('Bizom report 19823 → Client SFTP file')
  })

  it('reports names it cannot read', () => {
    const d = detectInterface('Something weird')
    expect(d.ok).toBe(false)
    expect(d.notes.length).toBeGreaterThan(0)
  })
})

group('maskSecrets', () => {
  it('masks token responses but keeps ids and empty values', () => {
    const t = '{"Result":"true","Reason":"","Token":"abc123","client_secret":"s3cr3t","user_id":"1371556","password":"pw","cookie":"CAKEPHP=xyz","refresh_token":""}'
    const m = maskSecrets(t)
    expect(m).toContain('"Token":"********"')
    expect(m).toContain('"client_secret":"********"')
    expect(m).toContain('"password":"********"')
    expect(m).toContain('"cookie":"********"')
    expect(m).toContain('"user_id":"1371556"')
    expect(m).toContain('"refresh_token":""')
    expect(m).not.toContain('abc123')
  })

  it('keeps OIP template expressions', () => {
    const url = "https://reports.bizom.in/reports/emailReport/19833?isDownload=1&access_token=${configs['0'].values['1'][0]}"
    expect(maskSecrets(url)).toBe(url)
  })

  it('masks literal tokens in URLs and headers', () => {
    expect(maskSecrets('https://x/y?access_token=abcdef&a=1')).toBe('https://x/y?access_token=********&a=1')
    expect(maskSecrets('Authorization: Bearer eyJabc.def')).toBe('Authorization: Bearer ********')
  })

  it('masks SFTP connection strings like the sheets do', () => {
    expect(maskSecrets('sftp_bizom-datalake|Pa55word|103.68.199.39|22|/NONPROD/staging/Calls|New|Processed|InProcess')).toBe(
      'sftp_bi***|*****|103.68.199.39|22|/NONPROD/staging/Calls|New|Processed|InProcess',
    )
    const already = 'royalca***|*****|integrationdata.bizom.in|22|/x|new'
    expect(maskSecrets(already)).toBe(already)
  })

  it('masks XML secrets', () => {
    expect(maskSecrets('<Password>hunter2</Password>')).toBe('<Password>********</Password>')
  })
})
