/**
 * Works out the kind of interface from its name, e.g.
 *   Calls_Report_19833_To_UltraTech_DataLake_File_Dev   → API to File  (Bizom report 19833 → SFTP file)
 *   Customer_SOA_Amruthanjan_File_To_Bizom_API_Dev       → File to API  (SFTP file → Bizom API)
 *   Product_Master_Navbharat_API_To_Bizom_API_Dev        → API to API   (client API → Bizom API)
 *   Attendance_Bizom_API_To_File_Dev                     → API to File  (Bizom API → SFTP file)
 */

import { available } from './library.ts'

export type EndKind = 'API' | 'FILE' | 'DB' | 'REPORT' | 'UNKNOWN'

export interface Endpoint {
  kind: EndKind
  bizom: boolean
}

export interface Detection {
  ok: boolean
  flow: string
  env: string
  source: Endpoint
  target: Endpoint
  reportId?: string
  /** Library preset ids, in order. */
  presets: string[]
  /** Plain-language reasons / warnings to show the user. */
  notes: string[]
}

const ENVS = ['dev', 'prod', 'qa', 'uat', 'staging', 'test', 'sit']

function endpoint(tokens: string[]): Endpoint & { reportId?: string } {
  const t = tokens.map((x) => x.toLowerCase())
  const bizom = t.includes('bizom')
  const ri = t.indexOf('report')
  if (ri >= 0) {
    const id = tokens.slice(ri + 1).find((x) => /^\d+$/.test(x))
    return { kind: 'REPORT', bizom: true, reportId: id }
  }
  // The token nearest the "_To_" wins: "…_File_To_…" is a file even if "API" appears earlier.
  for (let i = t.length - 1; i >= 0; i--) {
    if (t[i] === 'api' || t[i] === 'apis') return { kind: 'API', bizom }
    if (t[i] === 'file' || t[i] === 'files' || t[i] === 'sftp' || t[i] === 'csv' || t[i] === 'ftp') return { kind: 'FILE', bizom }
    if (t[i] === 'db' || t[i] === 'database' || t[i] === 'sql' || t[i] === 'table') return { kind: 'DB', bizom }
  }
  return { kind: 'UNKNOWN', bizom }
}

const word = (k: EndKind) => (k === 'FILE' ? 'File' : k === 'DB' ? 'DB' : k === 'UNKNOWN' ? '?' : 'API')

export function detectInterface(name: string): Detection {
  const notes: string[] = []
  const clean = name.trim().replace(/\.xlsx?$/i, '').replace(/^STCD_/i, '').replace(/[\s-]+/g, '_')
  const parts = clean.split(/_to_/i)
  if (parts.length < 2 || !parts[0] || !parts[1]) {
    return { ok: false, flow: '', env: '', source: { kind: 'UNKNOWN', bizom: false }, target: { kind: 'UNKNOWN', bizom: false }, presets: [], notes: ['Name has no “_To_”, so the flow could not be detected. Pick it below.'] }
  }
  const left = parts[0].split('_').filter(Boolean)
  const right = parts.slice(1).join('_To_').split('_').filter(Boolean)

  let env = ''
  const last = right[right.length - 1]?.toLowerCase()
  if (last && ENVS.includes(last)) {
    env = right.pop()!
  } else {
    notes.push('No environment (Dev / Prod) at the end of the name.')
  }

  const src = endpoint(left)
  const tgt = endpoint(right)
  if (src.kind === 'UNKNOWN') notes.push('Could not tell whether the source is an API, a file or a database.')
  if (tgt.kind === 'UNKNOWN') notes.push('Could not tell whether the destination is an API, a file or a database.')

  // A side that is not explicitly Bizom: if the other side is a client system, assume this side is Bizom.
  if (!src.bizom && !tgt.bizom && src.kind !== 'UNKNOWN' && tgt.kind !== 'UNKNOWN') {
    if (tgt.kind === 'API') tgt.bizom = true
    else if (src.kind === 'API') src.bizom = true
    notes.push('“Bizom” is not in the name; assumed the Bizom side.')
  }

  const flow = `${word(src.kind)} to ${word(tgt.kind)}`
  const ok = src.kind !== 'UNKNOWN' && tgt.kind !== 'UNKNOWN'
  return { ok, flow: ok ? flow : '', env, source: src, target: tgt, reportId: src.reportId, presets: ok ? presetsFor(src, tgt) : [], notes }
}

export function presetsFor(src: Endpoint, tgt: Endpoint): string[] {
  const out: string[] = []
  if (src.bizom || tgt.bizom) out.push('bizom-token')
  else out.push('client-token')

  if (src.kind === 'REPORT') out.push('bizom-report', 'bizom-report-s3')
  else if (src.kind === 'API') out.push(src.bizom ? 'bizom-get' : 'client-get')
  else if (src.kind === 'FILE') out.push('file-read')
  else if (src.kind === 'DB') out.push('source-db')

  if (tgt.kind === 'FILE') out.push('file-write')
  else if (tgt.kind === 'API') out.push(tgt.bizom ? 'bizom-post' : 'client-post')
  else if (tgt.kind === 'DB') out.push('dest-db')

  if (src.kind !== 'REPORT') out.push('mapping')
  out.push('job')
  // A team entry someone removed from the library is replaced by the matching standard step.
  return out.map(available)
}

/** Flow chosen by hand (when the name cannot be read). */
export function presetsForFlow(flow: string): string[] {
  switch (flow) {
    case 'API to File': return presetsFor({ kind: 'API', bizom: true }, { kind: 'FILE', bizom: false })
    case 'File to API': return presetsFor({ kind: 'FILE', bizom: false }, { kind: 'API', bizom: true })
    case 'API to API': return presetsFor({ kind: 'API', bizom: false }, { kind: 'API', bizom: true })
    case 'File to File': return ['bizom-token', 'file-read', 'file-write', 'mapping', 'job']
    case 'DB to API': return presetsFor({ kind: 'DB', bizom: false }, { kind: 'API', bizom: true })
    case 'API to DB': return presetsFor({ kind: 'API', bizom: true }, { kind: 'DB', bizom: false })
    case 'DB to File': return ['bizom-token', 'source-db', 'file-write', 'mapping', 'job']
    case 'File to DB': return ['bizom-token', 'file-read', 'dest-db', 'mapping', 'job']
    case 'DB to DB': return ['client-token', 'source-db', 'dest-db', 'mapping', 'job']
    default: return ['bizom-token', 'job']
  }
}

export const FLOWS = ['API to File', 'File to API', 'API to API', 'File to File', 'DB to API', 'API to DB', 'DB to File', 'File to DB', 'DB to DB']

export function describe(d: Detection): string {
  if (!d.ok) return ''
  const side = (e: Endpoint, id?: string) =>
    e.kind === 'REPORT' ? `Bizom report${id ? ` ${id}` : ''}` : `${e.bizom ? 'Bizom' : 'Client'} ${e.kind === 'FILE' ? 'SFTP file' : 'API'}`
  return `${side(d.source, d.reportId)} → ${side(d.target)}`
}
