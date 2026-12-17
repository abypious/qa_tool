import { useEffect, useSyncExternalStore } from 'react'
import { DEFAULT_OWNER, uid, type Status, type Step, type TestCase, type TestType } from './types.ts'
import { api } from './store.ts'

/**
 * The step library. Each preset is one block the user can drag into a QA sheet, with the test cases
 * we normally write for it (taken from the existing STCD_* sheets).
 *
 * Two kinds of entries:
 *  - Standard steps (PRESETS): fixed in the app, the same for everyone, never edited.
 *  - Team entries: added and edited by the team on the Library page, each with an owner. They are
 *    stored on the server (library.json). Until the team first saves the library, the team entries
 *    are TEAM_START (the report S3 link, Bizom / client API steps the tool has always offered).
 */

export interface CaseTemplate {
  tcId: string
  input: string
  expected: string
  testType: TestType
  /** Filled in for you when the response is always the same (e.g. Bizom's invalid-login reply). */
  actual?: string
  /** Starting status, for checks that always pass (the Bizom token step). */
  status?: Status
}

/** What Bizom's token API always returns for a wrong username or password. */
export const BIZOM_INVALID_LOGIN = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
    <Result>0</Result>
    <Reason>Invalid username/ password</Reason>
    <Token/>
</Response>`

export type PresetGroup = 'Authentication' | 'Source' | 'Destination' | 'Checks' | 'Other'
export type ApiLabel = 'API URL' | 'SFTP connection' | 'DB connection' | ''
export const API_LABELS: { value: ApiLabel; label: string }[] = [
  { value: 'API URL', label: 'API URL' },
  { value: 'SFTP connection', label: 'SFTP connection (file)' },
  { value: 'DB connection', label: 'DB connection' },
  { value: '', label: 'Not used' },
]

export interface Preset {
  id: string
  /** Name in the library panel. */
  name: string
  /** Label written in the STEP NO column. */
  title: string
  group: PresetGroup
  description: string
  /** What goes in API USED for this step; '' = column not used. */
  apiLabel: ApiLabel
  apiDefault?: string
  /** Added when the step is created. */
  cases: CaseTemplate[]
  /** Offered under "Add test case" for this step. */
  extras: CaseTemplate[]
  /** Checks have no step number of their own (like Mapping / Job rows in the sheets). */
  numbered: boolean
  /** Standard step: fixed in the app, cannot be edited or removed. */
  builtIn?: boolean
  /** Team entries: who looks after this entry. */
  owner?: string
  updatedAt?: string
}

const BIZOM_TOKEN_CASES: CaseTemplate[] = [
  {
    tcId: 'TC_API_001',
    input: 'Correct credentials are given in token API and the interface is triggered',
    expected: 'Response body contains a token field\n\nToken field is not null or empty\n\nAPI responds with HTTP status 200',
    testType: 'Positive',
    status: 'Passed',
  },
  {
    tcId: 'TC_API_002',
    input: 'Invalid credentials are given to token API and interface is triggered',
    expected: 'API responds with an error status code\n\nResponse body does not contain a token\n\nResponse body contains an error message',
    testType: 'Negative',
    actual: BIZOM_INVALID_LOGIN,
    status: 'Passed',
  },
]

const SFTP_CONNECT: CaseTemplate[] = [
  { tcId: 'TC_SFTP_001', input: 'Correct host and port is given and tested in terminal', expected: 'Path is whitelisted for all servers', testType: 'Positive' },
  { tcId: 'TC_SFTP_009', input: 'Incorrect port is given and tested in terminal', expected: 'Connection is not established', testType: 'Negative' },
]
const SFTP_PATH: CaseTemplate = { tcId: 'TC_SFTP_002', input: '', expected: 'Correct path is configured\n\nRequired folders are present in the path', testType: 'Validation' }
const SFTP_SETTINGS: CaseTemplate = { tcId: 'TC_SFTP_004', input: '', expected: 'Mandatory step settings are present', testType: 'Validation' }

const PAYLOAD_AS_PER_REQ = (tcId: string, input: string): CaseTemplate => ({
  tcId,
  input,
  expected: 'Ensure payload is as per the requirement',
  testType: 'Validation',
})

const STANDARD: Omit<Preset, 'builtIn'>[] = [
  // ───────────── Authentication ─────────────
  {
    id: 'bizom-token',
    name: 'Bizom Token',
    title: 'Token',
    group: 'Authentication',
    description: 'Bizom directLogin token call',
    apiLabel: 'API URL',
    apiDefault: 'https://stagingapi.bizomstaging.in/oauth/directLogin/xml',
    cases: BIZOM_TOKEN_CASES,
    extras: [],
    numbered: true,
  },
  {
    id: 'client-token',
    name: 'Client Token',
    title: 'Client_Token',
    group: 'Authentication',
    description: 'Token / login call of the client system',
    apiLabel: 'API URL',
    cases: [
      { tcId: 'TC_CL_API_001', input: 'Correct credentials are given in client token API and the interface is triggered', expected: 'Response body contains a token field\n\nToken field is not null or empty\n\nAPI responds with HTTP status 200', testType: 'Positive' },
      { tcId: 'TC_CL_API_002', input: 'Invalid credentials are given to client token API and interface is triggered', expected: 'API responds with an error status code\n\nResponse body does not contain a token', testType: 'Negative' },
    ],
    extras: [],
    numbered: true,
  },

  // ───────────── Source: one API, one file, one database ─────────────
  {
    id: 'source-api',
    name: 'Get API',
    title: 'Get_API',
    group: 'Source',
    description: 'Read data from an API (Bizom or client)',
    apiLabel: 'API URL',
    cases: [
      { tcId: 'TC_API_003', input: 'Valid credential is given to get API and the interface is triggered', expected: 'API is returning valid data', testType: 'Positive' },
      { tcId: 'TC_API_004', input: 'Invalid credentials are given to API and interface is triggered', expected: 'API should throw some error message\n\nAPI responds with an error status code', testType: 'Negative' },
      { tcId: 'TC_API_005', input: 'GET API is returning valid response', expected: 'For single and multiple data API response should be consistent', testType: 'Validation' },
      { tcId: 'TC_API_006', input: 'GET API is returning valid response', expected: 'Batch execution is correctly happening', testType: 'Validation' },
    ],
    extras: [],
    numbered: true,
  },
  {
    id: 'file-read',
    name: 'File Read',
    title: 'File read',
    group: 'Source',
    description: 'Pick up a file from an SFTP folder',
    apiLabel: 'SFTP connection',
    apiDefault: '',
    cases: [
      { tcId: 'TC_SFTP_003', input: 'File is placed in path and interface is triggered', expected: 'File is getting read without any error', testType: 'Validation' },
      ...SFTP_CONNECT,
      { tcId: 'TC_SFTP_006', input: 'Batch size is set to 2 and interface is triggered', expected: 'Data should be read batch by batch\n\nComplete data is fetched', testType: 'Validation' },
      { tcId: 'TC_SFTP_011', input: 'No file is present in new folder', expected: 'Only token step should execute', testType: 'Validation' },
      SFTP_SETTINGS,
      { tcId: 'TC_SFTP_008', input: 'Grouping is done correctly based on .....', expected: 'Grouping is done correctly based on invoice id\n\nAll the line items are included in the group', testType: 'Validation' },
    ],
    extras: [SFTP_PATH],
    numbered: true,
  },
  {
    id: 'source-db',
    name: 'DB Read',
    title: 'DB_Retrieve',
    group: 'Source',
    description: 'Read data from a database (query / table / procedure)',
    apiLabel: 'DB connection',
    cases: [
      { tcId: 'TC_DB_001', input: 'Correct host and port is given and tested in terminal', expected: 'DB is whitelisted for all servers', testType: 'Positive' },
      { tcId: 'TC_DB_002', input: 'Incorrect port and host is given and tested in terminal', expected: 'Connection should not be established', testType: 'Negative' },
      { tcId: 'TC_DB_003', input: '', expected: 'Correct DB details are configured', testType: 'Validation' },
      { tcId: 'TC_DB_004', input: 'Correct DB details are configured and interface is triggered', expected: 'DB is returning valid response', testType: 'Positive' },
      { tcId: 'TC_DB_005', input: 'Incorrect DB credentials are given and interface is triggered', expected: 'It should throw some error message', testType: 'Negative' },
      { tcId: 'TC_DB_006', input: 'DB is returning valid response', expected: 'Batch size is given as ..... and tested in the interface', testType: 'Validation' },
      { tcId: 'TC_DB_007', input: '', expected: 'Mandatory step settings are added', testType: 'Validation' },
    ],
    extras: [
      { tcId: 'TC_DB_008', input: 'DB is returning valid response', expected: 'Date filter is added to fetch data for ..... (e.g. 3 months)', testType: 'Validation' },
    ],
    numbered: true,
  },
  {
    id: 'bizom-report',
    name: 'Bizom Report',
    title: 'Report',
    group: 'Source',
    description: 'emailReport call that queues a Bizom report',
    apiLabel: 'API URL',
    apiDefault: 'https://reports.bizom.in/reports/emailReport/<REPORT_ID>',
    cases: [
      { tcId: 'TC_API_003', input: 'Valid token is given to API and the interface is triggered', expected: 'API is returning valid data', testType: 'Positive' },
      { tcId: 'TC_API_004', input: 'Invalid token is given and interface is triggered', expected: 'API should throw some error message\n\nAPI responds with an error status code', testType: 'Negative' },
      { tcId: 'TC_API_011', input: 'Report Id is configured in the API', expected: 'Correct report id is configured in the API', testType: 'Validation' },
    ],
    extras: [],
    numbered: true,
  },

  // ───────────── Destination: one API, one file, one database ─────────────
  {
    id: 'dest-api',
    name: 'Post API',
    title: 'Post_API',
    group: 'Destination',
    description: 'Send data to an API (Bizom or client)',
    apiLabel: 'API URL',
    cases: [
      { tcId: 'TC_API_007', input: 'Correct payload and authentication are given to interface and triggered', expected: 'API responds with valid response', testType: 'Positive' },
      { tcId: 'TC_API_008', input: 'Invalid credentials given to the API and interface is triggered', expected: 'API should throw some error message\n\nAPI responds with an error status code', testType: 'Negative' },
      { tcId: 'TC_API_009', input: 'Interface is triggered', expected: 'All data from get step is posted', testType: 'Validation' },
      PAYLOAD_AS_PER_REQ('TC_API_010', 'Interface is triggered'),
    ],
    extras: [
      { tcId: 'TC_API_017', input: 'Mandatory fields are missing in the request', expected: 'API should throw some error message\n\nAPI should return proper result flag', testType: 'Negative' },
    ],
    numbered: true,
  },
  {
    id: 'file-write',
    name: 'File Write',
    title: 'File_Step',
    group: 'Destination',
    description: 'Write the data as a file to an SFTP folder',
    apiLabel: 'SFTP connection',
    apiDefault: '',
    // As in the team's file-posting sheets (e.g. Retailer Master Okaya → LWS file).
    cases: [
      ...SFTP_CONNECT,
      { tcId: 'TC_SFTP_003', input: 'GET_API is returning valid response. It is passed to File create step', expected: 'File is getting uploaded without any error', testType: 'Positive' },
      { tcId: 'TC_SFTP_010', input: 'No data from get step', expected: 'Empty files are uploaded / not uploaded as per the requirement', testType: 'Validation' },
      SFTP_PATH,
      SFTP_SETTINGS,
      { tcId: 'TC_SFTP_005', input: 'API is returning valid response', expected: 'Complete data from get step is uploaded in file', testType: 'Validation' },
      { tcId: 'TC_SFTP_006', input: 'API is returning valid response', expected: 'Correct file name is configured', testType: 'Validation' },
    ],
    extras: [],
    numbered: true,
  },
  {
    id: 'dest-db',
    name: 'DB Write',
    title: 'DB_Write',
    group: 'Destination',
    description: 'Insert / update data in a database table',
    apiLabel: 'DB connection',
    cases: [
      { tcId: 'TC_DB_009', input: 'Correct host and port is given and tested in terminal', expected: 'DB is whitelisted for all servers', testType: 'Positive' },
      { tcId: 'TC_DB_010', input: 'Incorrect DB credentials are given and interface is triggered', expected: 'Connection should not be established\n\nIt should throw some error message', testType: 'Negative' },
      { tcId: 'TC_DB_011', input: 'Previous step is returning valid response and interface is triggered', expected: 'All the records are inserted / updated in the target table', testType: 'Validation' },
      { tcId: 'TC_DB_012', input: 'Mandatory columns are missing in the data', expected: 'Record is rejected\n\nProper error message is logged', testType: 'Negative' },
      { tcId: 'TC_DB_013', input: '', expected: 'Mandatory step settings are added', testType: 'Validation' },
    ],
    extras: [
      { tcId: 'TC_DB_014', input: 'Same record is sent again and the interface is triggered', expected: 'Duplicate records are handled as per the requirement (no duplicate rows)', testType: 'Validation' },
    ],
    numbered: true,
  },

  // ───────────── Checks ─────────────
  {
    id: 'mapping',
    name: 'Mapping',
    title: 'Mapping',
    group: 'Checks',
    description: 'Fields are mapped as per the mapping sheet',
    apiLabel: '',
    cases: [{ tcId: 'TC_MAP_001', input: '', expected: 'Mapping is done as per mapping sheet', testType: 'Validation' }],
    extras: [],
    numbered: false,
  },
  {
    id: 'requirement',
    name: 'Business Rule',
    title: 'Requirement',
    group: 'Checks',
    description: 'A rule from the ticket, e.g. "skip rows where Doc No is blank"',
    apiLabel: '',
    cases: [{ tcId: 'TC_REQ_001', input: '', expected: '', testType: 'Validation' }],
    extras: [],
    numbered: false,
  },
  {
    id: 'job',
    name: 'Job Settings',
    title: 'Job',
    group: 'Checks',
    description: 'Mandatory job settings are added',
    apiLabel: '',
    cases: [{ tcId: 'TC_JOB_001', input: '', expected: 'Mandatory job settings are added', testType: 'Validation' }],
    extras: [],
    numbered: false,
  },
  {
    id: 'subloop',
    name: 'Subloop',
    title: 'Subloop',
    group: 'Checks',
    description: 'A subloop of the job (e.g. one call per record) is triggered correctly',
    apiLabel: '',
    cases: [{ tcId: 'TC_SUB_001', input: '', expected: 'Subloop is correctly triggered', testType: 'Validation' }],
    extras: [],
    // Has its own step number in the sheets ("3 / Subloop"), unlike the other checks.
    numbered: true,
  },
  {
    id: 'graalvm',
    name: 'GraalVM',
    title: 'GraalVM',
    group: 'Other',
    description: 'GraalVM script of the job (transformation / custom logic) runs and gives the expected output',
    apiLabel: '',
    cases: [
      { tcId: 'TC_GVM_001', input: '', expected: 'GraalVM script is executed without errors', testType: 'Positive' },
      { tcId: 'TC_GVM_002', input: '', expected: 'GraalVM script output is as expected', testType: 'Validation' },
    ],
    extras: [],
    numbered: true,
  },
  {
    id: 'global-variable',
    name: 'Global Variable',
    title: 'Global Variable',
    group: 'Other',
    description: 'Global variables of the job (e.g. last run time) are read and updated correctly',
    apiLabel: '',
    cases: [
      { tcId: 'TC_GV_001', input: '', expected: 'Global variable is read correctly', testType: 'Validation' },
      { tcId: 'TC_GV_002', input: '', expected: 'Global variable is updated after the run', testType: 'Validation' },
    ],
    extras: [],
    numbered: true,
  },
]

/** Standard steps: fixed, never edited. */
export const PRESETS: Preset[] = STANDARD.map((p) => ({ ...p, builtIn: true }))

/** Team entries the library starts with (until the team saves its own list). Editable like any team entry. */
export const TEAM_START: Preset[] = ([
  {
    id: 'bizom-report-s3',
    name: 'Report S3 URL',
    title: 'Fetch_S3_URL',
    group: 'Source',
    description: 'fetchs3URL call that returns the report file link',
    apiLabel: 'API URL',
    apiDefault: 'https://reports.bizom.in/reportdownloads/fetchs3URL',
    cases: [
      { tcId: 'TC_API_012', input: 'Correct id, filehash and authentication are given to API and interface is triggered', expected: 'API responds with HTTP status 200\n\nAPI should return S3 URL', testType: 'Positive' },
      { tcId: 'TC_API_013', input: 'Incorrect filehash/id is given to the API and interface is triggered', expected: 'API responds with HTTP error status code\n\nAPI should throw some error message', testType: 'Negative' },
    ],
    extras: [],
    numbered: true,
  },
  {
    id: 'bizom-get',
    name: 'Get API (Bizom)',
    title: 'GET_API',
    group: 'Source',
    description: 'Read data from a Bizom API',
    apiLabel: 'API URL',
    cases: [
      { tcId: 'TC_API_003', input: 'Valid token is given to get API and the interface is triggered', expected: 'API is returning valid response', testType: 'Positive' },
      { tcId: 'TC_API_004', input: 'Invalid credentials are given to the GET API and interface is triggered', expected: 'API should throw some error message\n\nAPI responds with an error status code', testType: 'Negative' },
    ],
    extras: [
      { tcId: 'TC_API_005', input: 'Batch size is set to 1 and interface is triggered', expected: 'Batch execution is correctly happening', testType: 'Validation' },
      { tcId: 'TC_API_006', input: 'Correct token is given to the API and interface is triggered', expected: 'For single and multiple data, API response should be consistent', testType: 'Validation' },
    ],
    numbered: true,
  },
  {
    id: 'client-get',
    name: 'Get API (Client)',
    title: 'Get_API',
    group: 'Source',
    description: 'Read data from the client system API',
    apiLabel: 'API URL',
    cases: [
      { tcId: 'TC_CL_API_003', input: 'Valid credential is given to get API and the interface is triggered', expected: 'API is returning valid data', testType: 'Positive' },
      { tcId: 'TC_CL_API_004', input: 'Invalid credentials are given to API and interface is triggered', expected: 'API should throw some error message\n\nAPI responds with an error status code', testType: 'Negative' },
      { tcId: 'TC_CL_API_005', input: 'GET API is returning valid response', expected: 'For single and multiple data API response should be consistent', testType: 'Validation' },
      { tcId: 'TC_CL_API_006', input: 'GET API is returning valid response', expected: 'Batch execution is correctly happening', testType: 'Validation' },
    ],
    extras: [],
    numbered: true,
  },
  {
    id: 'bizom-post',
    name: 'Post API (Bizom)',
    title: 'Post_API',
    group: 'Destination',
    description: 'Send data to a Bizom API',
    apiLabel: 'API URL',
    cases: [
      { tcId: 'TC_API_005', input: 'Correct payload and authentication are given to interface and triggered', expected: 'API responds with valid response', testType: 'Positive' },
      { tcId: 'TC_API_004', input: 'Invalid credentials given to the API and interface is triggered', expected: 'API should throw some error message\n\nAPI responds with an error status code', testType: 'Negative' },
      { tcId: 'TC_API_017', input: 'Mandatory fields are missing in the request', expected: 'API should throw some error message\n\nAPI should return proper result flag', testType: 'Negative' },
      { tcId: 'TC_API_009', input: 'Interface is triggered', expected: 'All data from get step is posted', testType: 'Validation' },
      PAYLOAD_AS_PER_REQ('TC_API_010', 'Interface is triggered'),
    ],
    extras: [],
    numbered: true,
  },
  {
    id: 'client-post',
    name: 'Post API (Client)',
    title: 'Post_API',
    group: 'Destination',
    description: 'Send data to the client system API',
    apiLabel: 'API URL',
    cases: [
      { tcId: 'TC_CL_API_007', input: 'Correct payload and authentication are given to interface and triggered', expected: 'API responds with valid response', testType: 'Positive' },
      { tcId: 'TC_CL_API_008', input: 'Invalid credentials given to the API and interface is triggered', expected: 'API should throw some error message\n\nAPI responds with an error status code', testType: 'Negative' },
      PAYLOAD_AS_PER_REQ('TC_CL_API_009', 'GET API is returning valid response'),
      { tcId: 'TC_CL_API_010', input: 'Mandatory fields missing', expected: 'API should throw some error message\n\nAPI should return proper result flag', testType: 'Validation' },
    ],
    extras: [],
    numbered: true,
  },
] as Preset[]).map((p) => ({ ...p, owner: DEFAULT_OWNER, updatedAt: '2026-12-16T00:00:00.000Z' }))

export const GROUPS: PresetGroup[] = ['Authentication', 'Source', 'Destination', 'Checks', 'Other']

// ───────────── The shared library (standard + team entries) ─────────────

interface LibraryState { version: number; team: Preset[]; loaded: boolean; error: string }
let state: LibraryState = { version: 0, team: TEAM_START, loaded: false, error: '' }
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((f) => f())
const set = (next: Partial<LibraryState>) => { state = { ...state, ...next }; emit() }

/** Every step offered in the library right now. */
export const allPresets = (): Preset[] => [...PRESETS, ...state.team]
export const teamPresets = (): Preset[] => state.team

/** Also finds team entries that were since removed, so sheets made from them still show correctly. */
export const presetById = (id: string): Preset | undefined =>
  PRESETS.find((p) => p.id === id) ?? state.team.find((p) => p.id === id) ?? TEAM_START.find((p) => p.id === id)

/** Standard step that replaces a team entry nobody has in the library any more. */
const FALLBACK: Record<string, string> = {
  'bizom-report-s3': 'source-api', 'bizom-get': 'source-api', 'client-get': 'source-api',
  'bizom-post': 'dest-api', 'client-post': 'dest-api',
}
/** `id` if it is in the library now, else the closest standard step. */
export const available = (id: string): string =>
  PRESETS.some((p) => p.id === id) || state.team.some((p) => p.id === id) ? id : (FALLBACK[id] ?? id)

interface ServerLibrary { version: number; presets: Preset[] }
// A team entry that has since become a standard step (same id) is dropped: the standard one wins.
const fromServer = (l: ServerLibrary): Preset[] =>
  l.version === 0 ? TEAM_START : l.presets.filter((p) => !PRESETS.some((s) => s.id === p.id)).map((p) => ({ ...p, builtIn: false }))

let loading: Promise<void> | null = null
export function loadLibrary(): Promise<void> {
  loading ??= api<ServerLibrary>('/library')
    .then((l) => set({ version: l.version, team: fromServer(l), loaded: true, error: '' }))
    .catch((e: Error) => set({ loaded: true, error: e.message }))
    .finally(() => { loading = null })
  return loading
}

/**
 * Applies one change to the latest team list and saves it. If someone else saved in between,
 * the change is applied again on top of theirs.
 */
export async function changeLibrary(change: (team: Preset[]) => Preset[], note = ''): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const l = await api<ServerLibrary>('/library')
    const team = change(fromServer(l)).map(({ builtIn: _b, ...p }) => p)
    try {
      const saved = await api<ServerLibrary>('/library', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: l.version, presets: team, note }) })
      set({ version: saved.version, team: fromServer(saved), loaded: true, error: '' })
      return
    } catch (e) {
      if (attempt >= 2 || !/changed by someone else/.test((e as Error).message)) throw e
    }
  }
}

/** The library for React; loads it from the server once per page. */
export function useLibrary(): { all: Preset[]; team: Preset[]; loaded: boolean; error: string } {
  const s = useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f) }, () => state)
  useEffect(() => { if (!state.loaded) void loadLibrary() }, [])
  return { all: [...PRESETS, ...s.team], team: s.team, loaded: s.loaded, error: s.error }
}

/** A name not used by another entry of the same group (standard steps included). */
export function nameTaken(name: string, group: PresetGroup, exceptId?: string): boolean {
  const n = name.trim().toLowerCase()
  return allPresets().some((p) => p.id !== exceptId && p.group === group && p.name.trim().toLowerCase() === n)
}

export const caseFrom = (t: CaseTemplate): TestCase => ({
  id: uid(),
  tcId: t.tcId,
  input: t.input,
  expected: t.expected,
  actual: t.actual ?? '',
  status: t.status ?? '',
  remarks: '',
  testType: t.testType,
  evidence: [],
})

export const blankCase = (tcId = ''): TestCase => caseFrom({ tcId, input: '', expected: '', testType: 'Validation' })

/** Next free number for an ID family, e.g. TC_REQ_003 after TC_REQ_001 and TC_REQ_002. */
export function nextTcId(prefix: string, used: string[]): string {
  const nums = used.filter((id) => id.startsWith(prefix)).map((id) => Number(id.slice(prefix.length)) || 0)
  const n = (nums.length ? Math.max(...nums) : 0) + 1
  return `${prefix}${String(n).padStart(3, '0')}`
}

/**
 * Whose API a step calls, from its URL: Bizom (BZ) or the client (CL). Undefined while there is no URL yet.
 * Bizom: the host has "bizom" in it (api.bizom.in, stagingapi.bizomstaging.in, reports.bizom.in…) or the
 * URL is an OIP setting named after Bizom (${configs.bizom.url}/…).
 */
export function apiSide(apiUsed: string): 'BZ' | 'CL' | undefined {
  const t = apiUsed.trim()
  if (!t) return undefined
  const m = /(?:https?:\/\/)?((?:\$\{[^}]*\}|[\w-]+(?:\.[\w-]+)+)(?::\d+)?)(?=[/?#\s]|$)/i.exec(t)
  if (!m) return undefined
  return /bizom/i.test(m[1]!) ? 'BZ' : 'CL'
}

const API_TC = /^TC_(?:(?:BZ|CL)_)?API_(\d+[A-Z]?)$/i

/** TC_API_003, TC_BZ_API_003 and TC_CL_API_003 are the same test case: the form without BZ / CL. */
export const baseTcId = (id: string) => id.trim().replace(API_TC, 'TC_API_$1')

/** The test case ID for a step calling `side`'s API: TC_API_003 → TC_BZ_API_003 / TC_CL_API_003. Other IDs stay. */
export function sideTcId(id: string, side: 'BZ' | 'CL' | undefined): string {
  return side && API_TC.test(id.trim()) ? id.trim().replace(API_TC, `TC_${side}_API_$1`) : id
}

/** API test case IDs of a step named after whose API its URL calls (BZ for Bizom, CL for the client). */
export function tagApiCases(step: Step): Step {
  if (presetById(step.presetId)?.apiLabel !== 'API URL') return step
  const side = apiSide(step.apiUsed)
  if (!side) return step
  let changed = false
  const cases = step.cases.map((c) => {
    const tcId = sideTcId(c.tcId, side)
    if (tcId === c.tcId) return c
    changed = true
    return { ...c, tcId }
  })
  return changed ? { ...step, cases } : step
}

/**
 * No test case ID twice in a sheet: cases of `step` whose ID is already used (by `taken`, the other
 * steps, or earlier in this step) get the next free number of their family — TC_CL_API_003 used by the
 * client token step → the get step's copy becomes TC_CL_API_011 (one past the highest TC_CL_API_ number).
 * IDs without a number at the end are left as they are.
 */
export function uniqueTcIds(step: Step, taken: string[]): Step {
  const used = taken.map((x) => x.trim().toUpperCase()).filter(Boolean)
  let changed = false
  const cases = step.cases.map((c) => {
    const id = c.tcId.trim()
    const m = /^(.*?_)(\d+)$/.exec(id)
    if (!m || !used.includes(id.toUpperCase())) { if (id) used.push(id.toUpperCase()); return c }
    const prefix = m[1]!
    const nums = used.filter((x) => x.startsWith(prefix.toUpperCase())).map((x) => Number(/(\d+)$/.exec(x)?.[1] ?? 0))
    const next = `${prefix}${String(Math.max(0, ...nums) + 1).padStart(Math.max(3, m[2]!.length), '0')}`
    used.push(next.toUpperCase())
    changed = true
    return { ...c, tcId: next }
  })
  return changed ? { ...step, cases } : step
}

/** The test case IDs of every step but `stepId`. */
export const idsOutside = (steps: Step[], stepId: string) => steps.filter((s) => s.id !== stepId).flatMap((s) => s.cases.map((c) => c.tcId))

export function stepFromPreset(presetId: string, overrides: Partial<Pick<Step, 'apiUsed' | 'title'>> = {}): Step {
  const p = presetById(presetId)
  if (!p) throw new Error(`Unknown step type: ${presetId}`)
  return tagApiCases({
    id: uid(),
    presetId: p.id,
    title: overrides.title ?? p.title,
    apiUsed: overrides.apiUsed ?? p.apiDefault ?? '',
    cases: p.cases.map(caseFrom),
  })
}
