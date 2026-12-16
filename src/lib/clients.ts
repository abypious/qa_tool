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

export const loadClients = () => api<ClientList>('/clients')

export const saveClients = (list: ClientList) =>
  api<ClientList>('/clients', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(list) })
