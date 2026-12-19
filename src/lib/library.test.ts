import { describe, expect, it } from 'vitest'
import { apiSide, available, baseTcId, freeTcId, GROUPS, renumberTcIds, tcIdCounts, nameTaken, PRESETS, presetById, sideTcId, stepFromPreset, tagApiCases, TEAM_START, uniqueTcIds, withEdits, type Preset } from './library.ts'
import { detectInterface, presetsForFlow } from './detect.ts'
import { guessPreset } from './importXlsx.ts'
import { cleanEntry } from '../../server/library.ts'

describe('test case ID numbering', () => {
  const step = (ids: string[]) => ({ ...stepFromPreset('global-variable'), cases: ids.map((tcId) => ({ ...stepFromPreset('global-variable').cases[0]!, tcId })) })

  it('counts repeats ignoring case and spaces', () => {
    const m = tcIdCounts(['TC_REQ_001', ' tc_req_001', 'TC_REQ_002', ''])
    expect(m.get('TC_REQ_001')).toBe(2)
    expect(m.get('TC_REQ_002')).toBe(1)
    expect(m.has('')).toBe(false)
  })

  it('suggests one past the highest number of the family', () => {
    expect(freeTcId('TC_REQ_002', ['TC_REQ_002', 'TC_REQ_002', 'TC_REQ_007', 'TC_RES_020'])).toBe('TC_REQ_008')
    expect(freeTcId('TC_CL_API_003', ['TC_CL_API_003', 'TC_API_009'])).toBe('TC_CL_API_004')
    expect(freeTcId('Custom check', ['Custom check'])).toBeUndefined()
  })

  it('renumbers each family from 001 in sheet order, leaving other IDs', () => {
    const steps = [step(['TC_REQ_004', 'TC_BZ_API_007']), step(['TC_REQ_002', 'TC_REQ_002', 'Custom check', 'TC_BZ_API_001'])]
    const { steps: out, changes } = renumberTcIds(steps)
    expect(out.map((s) => s.cases.map((c) => c.tcId))).toEqual([['TC_REQ_001', 'TC_BZ_API_001'], ['TC_REQ_002', 'TC_REQ_003', 'Custom check', 'TC_BZ_API_002']])
    expect(changes).toEqual([['TC_REQ_004', 'TC_REQ_001'], ['TC_BZ_API_007', 'TC_BZ_API_001'], ['TC_REQ_002', 'TC_REQ_003'], ['TC_BZ_API_001', 'TC_BZ_API_002']])
  })

  it('changes nothing when the IDs are already in order', () => {
    const steps = [step(['TC_REQ_001', 'TC_REQ_002'])]
    const r = renumberTcIds(steps)
    expect(r.changes).toEqual([])
    expect(r.steps[0]).toBe(steps[0])
  })
})

describe('step library', () => {
  it('lays admin edits over the default steps, keeping id, group and numbering', () => {
    const gv = PRESETS.find((p) => p.id === 'global-variable')!
    const edit = { ...gv, name: 'Global Var', group: 'Source', numbered: false, cases: gv.cases.slice(0, 1) } as Preset
    const out = withEdits([edit, { ...edit, id: 'gone-from-app' }])
    expect(out.map((p) => p.id)).toEqual(PRESETS.map((p) => p.id))
    expect(out.find((p) => p.id === 'global-variable')).toMatchObject({ name: 'Global Var', group: gv.group, numbered: gv.numbered, builtIn: true, edited: true, cases: gv.cases.slice(0, 1) })
    expect(out.filter((p) => p.edited).length).toBe(1)
    expect(withEdits([])).toEqual(PRESETS)
  })

  it('has the fixed standard set: tokens, one API / File / DB per side plus Bizom Report and its S3 link, four checks', () => {
    const by = (g: string) => PRESETS.filter((p) => p.group === g).map((p) => p.name)
    expect(by('Authentication')).toEqual(['Bizom Token', 'Client Token'])
    expect(by('Source')).toEqual(['Get API', 'File Read', 'DB Read', 'Bizom Report', 'Report S3 URL'])
    expect(by('Destination')).toEqual(['Post API', 'File Write', 'DB Write'])
    expect(by('Checks')).toEqual(['Mapping', 'Business Rule', 'Job Settings', 'Subloop'])
    expect(by('Other')).toEqual(['GraalVM', 'Global Variable'])
    expect(PRESETS.every((p) => p.builtIn)).toBe(true)
    expect(GROUPS).toHaveLength(5)
  })

  it('has the report S3 link as a standard step, and starts the team entries with the Bizom / client API steps', () => {
    expect(presetById('bizom-report-s3')).toMatchObject({ builtIn: true, group: 'Source', name: 'Report S3 URL' })
    expect(available('bizom-report-s3')).toBe('bizom-report-s3')
    expect(TEAM_START.map((p) => p.id)).toEqual(['bizom-get', 'client-get', 'bizom-post', 'client-post'])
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
    expect(cl.cases.map((c) => c.tcId)).toEqual(['TC_CL_API_003', 'TC_CL_API_004', 'TC_CL_API_005', 'TC_CL_API_006', 'TC_CL_API_015'])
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
    expect(steps[1]!.cases.map((c) => c.tcId)).toEqual(['TC_CL_API_003', 'TC_CL_API_004', 'TC_CL_API_005', 'TC_CL_API_006', 'TC_CL_API_015'])
    // Taken numbers move on past the highest one in use (015).
    expect(steps[2]!.cases.map((c) => c.tcId)).toEqual(['TC_CL_API_016', 'TC_CL_API_017', 'TC_CL_API_018', 'TC_CL_API_019'])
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
