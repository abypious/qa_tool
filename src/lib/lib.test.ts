import { AVATARS, avatarFor } from './avatars.ts'
import { describe as group, expect, it } from 'vitest'
import { describe, detectInterface } from './detect.ts'
import { maskSecrets } from './mask.ts'

group('detectInterface — names from the existing QA sheets', () => {
  const cases: [string, string, string[]][] = [
    ['Calls_Report_10833_To_StoneCrest_DataLake_File_Dev', 'API to File', ['bizom-token', 'bizom-report', 'bizom-report-s3', 'file-write', 'job']],
    ['ActivityForm_Report_10841_To_StoneCrest_DataLake_File_Dev', 'API to File', ['bizom-token', 'bizom-report', 'bizom-report-s3', 'file-write', 'job']],
    ['Customer_SOA_Kestrel_File_To_Bizom_API_Dev', 'File to API', ['bizom-token', 'file-read', 'bizom-post', 'mapping', 'job']],
    ['SecondarySale_PetNova_File_To_Bizom_API_Dev', 'File to API', ['bizom-token', 'file-read', 'bizom-post', 'mapping', 'job']],
    ['Product_Master_Sunvale_API_To_Bizom_API_Dev', 'API to API', ['bizom-token', 'client-get', 'bizom-post', 'mapping', 'job']],
    ['Product_Master_Kindle_Prime_API_To_Bizom_API_Prod', 'API to API', ['bizom-token', 'client-get', 'bizom-post', 'mapping', 'job']],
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
    const d = detectInterface('STCD_Orders_Report_10823_To_StoneCrest_DataLake_File_Dev_11-12-2026.xlsx'.replace(/_\d{2}-\d{2}-\d{4}\.xlsx$/, ''))
    expect(d.reportId).toBe('10823')
    expect(d.env).toBe('Dev')
    expect(describe(d)).toBe('Bizom report 10823 → Client SFTP file')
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
    const url = "https://reports.bizom.in/reports/emailReport/10833?isDownload=1&access_token=${configs['0'].values['1'][0]}"
    expect(maskSecrets(url)).toBe(url)
  })

  it('masks other common secret headers and query keys', () => {
    expect(maskSecrets('{"X-Auth-Token":["abc123"],"Ocp-Apim-Subscription-Key":["k9"],"Accept":["x"]}')).toBe('{"X-Auth-Token":["********"],"Ocp-Apim-Subscription-Key":["********"],"Accept":["x"]}')
    expect(maskSecrets('https://api.x.com/v1/items?apikey=abc123&page=2&key=zz')).toBe('https://api.x.com/v1/items?apikey=********&page=2&key=********')
  })

  it('masks literal tokens in URLs and headers', () => {
    expect(maskSecrets('https://x/y?access_token=abcdef&a=1')).toBe('https://x/y?access_token=********&a=1')
    expect(maskSecrets('Authorization: Bearer eyJabc.def')).toBe('Authorization: Bearer ********')
  })

  it('masks form bodies and secret headers as OIP step history logs them', () => {
    const f = '{grant_type=[client_credentials], scope=[https://x/.default], client_id=[abc-123], client_secret=[S3cr3t~x]}'
    expect(maskSecrets(f)).toBe('{grant_type=[client_credentials], scope=[https://x/.default], client_id=[********], client_secret=[********]}')
    expect(maskSecrets('{"X-API-SECRET":["k1"],"X-Access-Key-Secret":["k2"],"API-Key":["k3"]}')).not.toMatch(/k1|k2|k3/)
  })

  it('masks header lists as OIP step history logs them', () => {
    const h = '{"Content-Type":["application/json"],"Authorization":["Basic dXNlcjpwYXNz"]}'
    expect(maskSecrets(h)).toBe('{"Content-Type":["application/json"],"Authorization":["********"]}')
  })

  it('masks SFTP connection strings like the sheets do', () => {
    expect(maskSecrets('sftp_bigdata-user|Pa55word|203.0.113.10|22|/NONPROD/staging/Calls|New|Processed|InProcess')).toBe(
      'sftp_bi***|*****|203.0.113.10|22|/NONPROD/staging/Calls|New|Processed|InProcess',
    )
    const already = 'petnova***|*****|sftp.example.com|22|/x|new'
    expect(maskSecrets(already)).toBe(already)
  })

  it('masks DB connection details', () => {
    expect(maskSecrets('com.microsoft.sqlserver.jdbc.SQLServerDriver|jdbc:sqlserver://10.1.2.3:1433;databaseName=sales|report_user|S3cret!pw|5')).toBe(
      'com.microsoft.sqlserver.jdbc.SQLServerDriver|jdbc:sqlserver://10.1.2.3:1433;databaseName=sales|report_***|*****|5',
    )
    expect(maskSecrets('jdbc:mysql://db.example:3306/app?user=app&password=hunter2')).toBe('jdbc:mysql://db.example:3306/app?user=app&password=********')
    expect(maskSecrets('Server=db;Database=x;User Id=sa;Password=hunter2;')).toBe('Server=db;Database=x;User Id=sa;Password=********;')
    const tpl = 'jdbc:sqlserver://h;password=${configs.db.password}'
    expect(maskSecrets(tpl)).toBe(tpl)
    const already = 'org.postgresql.Driver|jdbc:postgresql://h/db|report_***|*****|5'
    expect(maskSecrets(already)).toBe(already)
  })

  it('masks XML secrets', () => {
    expect(maskSecrets('<Password>hunter2</Password>')).toBe('<Password>********</Password>')
  })
})

group('API USED cleaning', async () => {
  const { cleanApiUrl, formatSftp, normalizeApiUsed } = await import('./clean.ts')

  it('keeps only the base URL of an OIP API step', () => {
    const pasted = '<#setting date_format="yyyy-MM-dd"><#setting time_format="HH:mm:ss">https://dev-m0jrsc3y.it-cpi021-rt.cfapps.in30.hana.ondemand.com/http/bizom/pricing_master?Page=${startSequence}&Calculatedfrom=${lastScheduledStartTime?date}&Calculatedto=${nextRunTime?date}&CalculatedAt=${lastScheduledStartTime?time}.000/${nextRunTime?time}.000&Pagesize=${endSequence}'
    expect(cleanApiUrl(pasted)).toBe('https://dev-m0jrsc3y.it-cpi021-rt.cfapps.in30.hana.ondemand.com/http/bizom/pricing_master')
  })

  it('drops template-built path parts and access tokens', () => {
    expect(cleanApiUrl("https://reports.bizom.in/reportdownloads/fetchs3URL/${configs['0'].values['1'][2]?c}/${configs['0'].values['1'][1]}?access_token=${configs['0'].values['1'][0]}"))
      .toBe('https://reports.bizom.in/reportdownloads/fetchs3URL')
    expect(cleanApiUrl("https://stagingapi.bizomstaging.in/outlets/addActivityFormData/json?access_token=${configs['0'].values['1']['Token']}"))
      .toBe('https://stagingapi.bizomstaging.in/outlets/addActivityFormData/json')
    expect(cleanApiUrl('https://stagingapi.bizomstaging.in/oauth/directLogin/xml')).toBe('https://stagingapi.bizomstaging.in/oauth/directLogin/xml')
  })

  it('formats an SFTP connection string, hiding the password', () => {
    expect(formatSftp('bizom|Fake***#$|203.0.113.20|21|/files/Dev|DistributorOutstandingBalance|Processed')).toBe(
      'Username: bizom\nPassword: ********\nHost: 203.0.113.20\nPort: 21\nPath: /files/Dev\nFolders: DistributorOutstandingBalance, Processed',
    )
    expect(formatSftp('not|a|connection')).toBeNull()
    expect(normalizeApiUsed('Username: bizom\nPassword: ********', 'SFTP connection')).toBe('Username: bizom\nPassword: ********')
  })
})

it('masks labelled password lines', () => {
  expect(maskSecrets('Username: bizom\nPassword: Fake#$1\nHost: x')).toBe('Username: bizom\nPassword: ********\nHost: x')
})

it('prefills Bizom invalid-login response on the token step', async () => {
  const { stepFromPreset, BIZOM_INVALID_LOGIN } = await import('./library.ts')
  const s = stepFromPreset('bizom-token')
  expect(s.cases[1]!.tcId).toBe('TC_BZ_API_002')
  expect(s.cases[1]!.actual).toBe(BIZOM_INVALID_LOGIN)
  expect(s.cases[0]!.actual).toBe('')
  expect(s.cases.map((c) => c.status)).toEqual(['Passed', 'Passed'])
  expect(stepFromPreset('client-token').cases.every((c) => c.status === '')).toBe(true)
  expect(maskSecrets(BIZOM_INVALID_LOGIN)).toBe(BIZOM_INVALID_LOGIN)
})

group('screenshot secret detection', async () => {
  const { findSecretBoxes, looksLikeSecret } = await import('./redact.ts')
  // Lay words out left to right, 8 px per character, one line = 20 px.
  const line = (y: number, ...texts: string[]) => {
    let x = 10
    return { words: texts.map((t) => { const w = { text: t, bbox: { x0: x, y0: y, x1: x + t.length * 8, y1: y + 16 } }; x += t.length * 8 + 8; return w }) }
  }

  it('hides the Authorization header value and the wrapped base64 line (the OIP step history screenshot)', () => {
    const b64 = 'c2ltNWI2M2Y1YTAtOTE1ZS00OGQxLTk4NWQtNWVhM2VkODI1NGU2IWlyMTUyfGl0LXJ0LWRldi1tMGpyc2MzeSFi=="]}'
    const boxes = findSecretBoxes([
      line(0, 'Step', '29108'),
      line(20, 'Header', '{"Content-Type":["application/json"],"Authorization":["Basic'),
      line(40, b64),
      line(60, 'Request', 'https://dev-m0jrsc3y.it-cpi021-rt.cfapps.in30.hana.ondemand.com/http/bizom/pricing_master?Page=351'),
      line(80, 'Status', 'SUCCESS'),
    ])
    expect(boxes.some((b) => b.y <= 20 && b.y + b.h >= 36)).toBe(true) // header line
    expect(boxes.some((b) => b.y <= 40 && b.y + b.h >= 56)).toBe(true) // base64 line
    expect(boxes.some((b) => b.y >= 57 && b.y < 100)).toBe(false) // URL and status untouched
    // The header box starts after "Authorization", not over "Header" / "Content-Type".
    const header = boxes.find((b) => b.y <= 20 && b.y + b.h >= 36)!
    expect(header.x).toBeGreaterThan(10 + 'Header '.length * 8 + '{"Content-Type":["application/json"],"'.length * 8)
  })

  it('hides JSON token / password values but not plain sentences', () => {
    expect(findSecretBoxes([line(0, '{"Result":"true","Token":"abc123xyz","user_id":"1"}')])).toHaveLength(1)
    expect(findSecretBoxes([line(0, 'password=hunter2')])).toHaveLength(1)
    expect(findSecretBoxes([line(0, 'Response', 'body', 'contains', 'a', 'token', 'field')])).toHaveLength(0)
    expect(findSecretBoxes([line(0, '"SoldToCustomer":"2100001743","Plant":"M100"')])).toHaveLength(0)
  })

  it('hides the password part of an SFTP string', () => {
    const b = findSecretBoxes([line(0, 'bizom|Fake#$12|203.0.113.20|21|/files/Dev')], 0)
    expect(b).toHaveLength(1)
    expect(b[0]!.x).toBe(10 + 6 * 8)
    expect(b[0]!.w).toBe('Fake#$12'.length * 8)
  })

  it('recognises credential-like words', () => {
    expect(looksLikeSecret('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc')).toBe(true)
    expect(looksLikeSecret('qu936iiq0260gbt4nsguq1536h9912ab')).toBe(true)
    expect(looksLikeSecret('2026-11-26T00:00:00.000')).toBe(false)
    expect(looksLikeSecret('DistributorOutstandingBalance')).toBe(false)
  })
})

group('profile pictures', () => {
  it('keeps the chosen one, otherwise picks the same one for an email every time', () => {
    expect(avatarFor({ email: 'a@x.test', avatar: 'night' })).toBe('night')
    expect(avatarFor({ email: 'a@x.test', avatar: 'not-a-picture' })).toBe(avatarFor({ email: 'A@x.test ' }))
    const picked = new Set(Array.from({ length: 60 }, (_, i) => avatarFor({ email: `person${i}@x.test` })))
    expect(picked.size).toBeGreaterThan(AVATARS.length / 2)
  })
})
