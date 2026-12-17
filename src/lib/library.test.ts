import { describe, expect, it } from 'vitest'
import { apiSide, available, baseTcId, GROUPS, nameTaken, PRESETS, presetById, sideTcId, stepFromPreset, tagApiCases, TEAM_START, uniqueTcIds } from './library.ts'
import { detectInterface, presetsForFlow } from './detect.ts'
import { guessPreset } from './importXlsx.ts'
import { cleanEntry } from '../../server/library.ts'

describe('step library', () => {
  it('has the fixed standard set: tokens, one API / File / DB per side plus Bizom Report, four checks', () => {
    const by = (g: string) => PRESETS.filter((p) => p.group === g).map((p) => p.name)
    expect(by('Authentication')).toEqual(['Bizom Token', 'Client Token'])
    expect(by('Source')).toEqual(['Get API', 'File Read', 'DB Read', 'Bizom Report'])
    expect(by('Destination')).toEqual(['Post API', 'File Write', 'DB Write'])
    expect(by('Checks')).toEqual(['Mapping', 'Business Rule', 'Job Settings', 'Subloop'])
    expect(by('Other')).toEqual(['GraalVM', 'Global Variable'])
    expect(PRESETS.every((p) => p.builtIn)).toBe(true)
    expect(GROUPS).toHaveLength(5)
  })

  it('starts the team entries with the report S3 link and Bizom / client API steps, owned and editable', () => {
    expect(TEAM_START.map((p) => p.id)).toEqual(['bizom-report-s3', 'bizom-get', 'client-get', 'bizom-post', 'client-post'])
    expect(TEAM_START.every((p) => !p.builtIn && p.owner)).toBe(true)
    expect(stepFromPreset('bizom-report').cases.length).toBeGreaterThan(0)
  })

  it('keeps unique names per group, standard steps included', () => {
    expect(nameTaken(' get api ', 'Source')).toBe(true)
    expect(nameTaken('Get API', 'Destination')).toBe(false)
    expect(nameTaken('Bizom Report', 'Source', 'bizom-report')).toBe(false)
    expect(nameTaken('Bizom Report', 'Source')).toBe(true)
  })

  it('falls back to a standard step only for entries that are not in the library', () => {
    expect(available('bizom-get')).toBe('bizom-get')
    expect(available('file-read')).toBe('file-read')
    expect(presetById('client-post')?.name).toBe('Post API (Client)')
  })

  it('detects database endpoints and suggests the DB steps', () => {
    const d = detectInterface('Stock_Oracle_DB_To_Bizom_API_Dev')
    expect(d.flow).toBe('DB to API')
    expect(d.presets).toEqual(['bizom-token', 'source-db', 'bizom-post', 'mapping', 'job'])
    expect(presetsForFlow('File to DB')).toEqual(['bizom-token', 'file-read', 'dest-db', 'mapping', 'job'])
    expect(guessPreset('DB_Write', [], '')).toBe('dest-db')
    expect(guessPreset('DB_Read', [], '')).toBe('source-db')
    expect(guessPreset('DB_Retrieve', [], '')).toBe('source-db')
    expect(guessPreset('Subloop', [], '')).toBe('subloop')
  })
})

describe('server library validation', () => {
  const base = { id: 't-abc123', name: 'Get API (SAP)', title: 'GET_API', group: 'Source', cases: [{ tcId: 'TC_API_001', input: 'x', expected: 'y', testType: 'Positive' }] }
  it('accepts a team entry and derives numbering from the group', () => {
    const e = cleanEntry({ ...base, owner: 'Sandra', builtIn: true, extra: 'dropped' })
    expect(e.owner).toBe('Sandra')
    expect(e.numbered).toBe(true)
    expect(cleanEntry({ ...base, group: 'Checks' }).numbered).toBe(false)
    expect('builtIn' in e).toBe(false)
  })
  it('refuses entries without a name, label or test case', () => {
    expect(() => cleanEntry({ ...base, name: ' ' })).toThrow(/name/)
    expect(() => cleanEntry({ ...base, cases: [] })).toThrow(/test case/)
    expect(() => cleanEntry({ ...base, id: '../x' })).toThrow(/id/)
  })
})

describe('Bizom / client API test case IDs', () => {
  it('tells Bizom URLs from client ones', () => {
    expect(apiSide('https://api.bizom.in/oauth/directLogin/xml')).toBe('BZ')
    expect(apiSide('https://stagingapi.bizomstaging.in/x')).toBe('BZ')
    expect(apiSide('${configs.bizom.baseUrl}/orders')).toBe('BZ')
    expect(apiSide('https://erp.client.com/api/v1/orders?source=bizom')).toBe('CL') // only the host counts
    expect(apiSide('https://10.2.3.4:8443/sap/orders')).toBe('CL')
    expect(apiSide('')).toBeUndefined()
    expect(apiSide('ask the client')).toBeUndefined()
  })

  it('names the API test cases BZ or CL from the step URL, and back', () => {
    const s = stepFromPreset('source-api')
    expect(s.cases[0]!.tcId).toBe('TC_API_003') // no URL yet
    const cl = tagApiCases({ ...s, apiUsed: 'https://erp.client.com/api' })
    expect(cl.cases.map((c) => c.tcId)).toEqual(['TC_CL_API_003', 'TC_CL_API_004', 'TC_CL_API_005', 'TC_CL_API_006'])
    const bz = tagApiCases({ ...cl, apiUsed: 'https://api.bizom.in/x' })
    expect(bz.cases[0]!.tcId).toBe('TC_BZ_API_003')
    expect(baseTcId('TC_BZ_API_003')).toBe('TC_API_003')
    expect(sideTcId('TC_SFTP_001', 'BZ')).toBe('TC_SFTP_001')
    expect(stepFromPreset('bizom-token').cases[0]!.tcId).toBe('TC_BZ_API_001')
    const file = stepFromPreset('file-read')
    expect(tagApiCases({ ...file, apiUsed: 'https://api.bizom.in' }).cases.map((c) => c.tcId)).toEqual(file.cases.map((c) => c.tcId)) // only API steps
  })
})

describe('test case numbers are not repeated in a sheet', () => {
  it('gives a step the next free numbers where its IDs are taken', () => {
    const url = 'https://erp.client.com/api'
    const token = tagApiCases({ ...stepFromPreset('client-token'), apiUsed: url })
    const get1 = tagApiCases({ ...stepFromPreset('source-api'), apiUsed: url })
    const get2 = tagApiCases({ ...stepFromPreset('client-get'), apiUsed: url })
    const steps = [token, get1, get2].reduce<ReturnType<typeof stepFromPreset>[]>((done, s) => [...done, uniqueTcIds(s, done.flatMap((x) => x.cases.map((c) => c.tcId)))], [])
    const all = steps.flatMap((s) => s.cases.map((c) => c.tcId))
    expect(new Set(all).size).toBe(all.length)
    expect(steps[0]!.cases.map((c) => c.tcId)).toEqual(['TC_CL_API_001', 'TC_CL_API_002'])
    expect(steps[1]!.cases.map((c) => c.tcId)).toEqual(['TC_CL_API_003', 'TC_CL_API_004', 'TC_CL_API_005', 'TC_CL_API_006'])
    expect(steps[2]!.cases.map((c) => c.tcId)).toEqual(['TC_CL_API_007', 'TC_CL_API_008', 'TC_CL_API_009', 'TC_CL_API_010'])
  })

  it('leaves IDs that are free, other families and IDs without a number alone', () => {
    const s = { ...stepFromPreset('file-read'), cases: [...stepFromPreset('file-read').cases.slice(0, 2), { ...stepFromPreset('file-read').cases[0]!, id: 'x', tcId: 'Custom check' }] }
    expect(s.cases.map((c) => c.tcId)).toEqual(['TC_SFTP_003', 'TC_SFTP_001', 'Custom check'])
    // TC_SFTP_001 is taken: one past the highest TC_SFTP_ number in use (003) → 004; the rest stay.
    expect(uniqueTcIds(s, ['TC_API_003', 'TC_SFTP_001']).cases.map((c) => c.tcId)).toEqual(['TC_SFTP_003', 'TC_SFTP_004', 'Custom check'])
    expect(uniqueTcIds(s, ['tc_sftp_003'])).not.toBe(s) // case does not matter
    expect(uniqueTcIds(s, ['TC_API_003'])).toBe(s) // nothing taken: unchanged
  })
})
