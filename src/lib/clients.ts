import { api } from './store.ts'

/** Client list (same fields as the OIP Work Tracker), stored on the server in clients.json. */

export interface Client {
  name: string
  priority: string
  env: string
  oipPoc: string
  oipSpoc: string
  bizomPoc: string
  bizomSpoc: string
  status: string
  interfaces: string[]
}

export interface ClientList {
  version: number
  me: string
  clients: Client[]
}

export const PRIORITIES = ['HIGH', 'MED', 'LOW', 'N/A']
export const CLIENT_STATUSES = ['Active', 'New', 'Stopped']
export const ENVIRONMENTS = ['New Prod', 'Old Prod', 'Staging', 'BAT Server', 'Not started yet']

export const emptyClient = (name = ''): Client => ({ name, priority: 'MED', env: '', oipPoc: '', oipSpoc: '', bizomPoc: '', bizomSpoc: '', status: 'Active', interfaces: [] })

export const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * The client list, kept for a minute: several pages and dialogs need it and it is ~30 KB, so moving
 * between pages no longer fetches it each time. Saving replaces it at once; `fresh` asks the server.
 */
let kept: { at: number; p: Promise<ClientList> } | null = null
export function loadClients(opts: { fresh?: boolean } = {}): Promise<ClientList> {
  if (!opts.fresh && kept && Date.now() - kept.at < 60_000) return kept.p
  const p = api<ClientList>('/clients')
  kept = { at: Date.now(), p }
  p.catch(() => { if (kept?.p === p) kept = null })
  return p
}

export async function saveClients(list: ClientList): Promise<ClientList> {
  const saved = await api<ClientList>('/clients', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(list) })
  kept = { at: Date.now(), p: Promise.resolve(saved) }
  return saved
}
