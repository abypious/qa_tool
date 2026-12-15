import { uid, type Status, type Step, type TestCase, type TestType } from './types.ts'

/**
 * The step library. Each preset is one block the user can drag into a QA sheet, with the test cases
 * we normally write for it (taken from the existing STCD_* sheets).
 *
 * Test case IDs follow what the current sheets use most often. Replace them here with the team's
 * official standard; nothing else in the app hard-codes an ID.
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

export type PresetGroup = 'Authentication' | 'Source' | 'Destination' | 'Checks'

export interface Preset {
  id: string
  /** Name in the library panel. */
  name: string
  /** Label written in the STEP NO column. */
  title: string
  group: PresetGroup
  description: string
  /** What goes in API USED for this step; '' = column not used. */
  apiLabel: 'API URL' | 'SFTP connection' | ''
  apiDefault?: string
  /** Added when the step is created. */
  cases: CaseTemplate[]
  /** Offered under "Add test case" for this step. */
  extras: CaseTemplate[]
  /** Checks have no step number of their own (like Mapping / Job rows in the sheets). */
  numbered: boolean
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

export const PRESETS: Preset[] = [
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

  // ───────────── Source ─────────────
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
    ],
    extras: [{ tcId: 'TC_CL_API_006', input: 'GET API is returning valid response', expected: 'Batch execution is correctly happening', testType: 'Validation' }],
    numbered: true,
  },
  {
    id: 'file-read',
    name: 'File Read (SFTP)',
    title: 'File read',
    group: 'Source',
    description: 'Pick up a file from an SFTP folder',
    apiLabel: 'SFTP connection',
    apiDefault: '',
    cases: [
      { tcId: 'TC_SFTP_003', input: 'File is placed in path and interface is triggered', expected: 'File is getting read without any error', testType: 'Validation' },
      ...SFTP_CONNECT,
      { tcId: 'TC_SFTP_011', input: 'No file is present in new folder', expected: 'Only token step should execute', testType: 'Validation' },
      SFTP_SETTINGS,
    ],
    extras: [
      { tcId: 'TC_SFTP_006', input: 'Batch size is set to 2 and interface is triggered', expected: 'Data should be read batch by batch\n\nComplete data is fetched', testType: 'Validation' },
      { tcId: 'TC_SFTP_008', input: 'Grouping is done correctly based on .....', expected: 'Grouping is done correctly based on invoice id\n\nAll the line items are included in the group', testType: 'Validation' },
      SFTP_PATH,
    ],
    numbered: true,
  },

  // ───────────── Destination ─────────────
  {
    id: 'file-write',
    name: 'File Write (SFTP)',
    title: 'File_Step',
    group: 'Destination',
    description: 'Write the data as a file to an SFTP folder',
    apiLabel: 'SFTP connection',
    apiDefault: '',
    cases: [
      ...SFTP_CONNECT,
      SFTP_PATH,
      { tcId: 'TC_SFTP_003', input: 'Get API is returning valid response. It is passed to File step', expected: 'File is getting uploaded without any error', testType: 'Validation' },
      SFTP_SETTINGS,
      { tcId: 'TC_SFTP_010', input: 'No data from get step', expected: 'Empty files are skipped', testType: 'Validation' },
    ],
    extras: [{ tcId: 'TC_SFTP_005', input: 'API is returning valid response', expected: 'Complete data from get step is uploaded in file', testType: 'Validation' }],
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
]

export const GROUPS: PresetGroup[] = ['Authentication', 'Source', 'Destination', 'Checks']

export const presetById = (id: string) => PRESETS.find((p) => p.id === id)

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

export function stepFromPreset(presetId: string, overrides: Partial<Pick<Step, 'apiUsed' | 'title'>> = {}): Step {
  const p = presetById(presetId)
  if (!p) throw new Error(`Unknown step type: ${presetId}`)
  return {
    id: uid(),
    presetId: p.id,
    title: overrides.title ?? p.title,
    apiUsed: overrides.apiUsed ?? p.apiDefault ?? '',
    cases: p.cases.map(caseFrom),
  }
}
