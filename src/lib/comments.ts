import { api } from './store.ts'

/** Review comments on sheets: written by client reviewers (or the team), answered and resolved by the team. */

export interface Reply { id: string; by: string; byName: string; reviewer: boolean; at: string; text: string }
export interface Comment {
  id: string
  sheetId: string
  sheetName: string
  client: string
  /** Empty: about the whole sheet. */
  caseId: string
  tcId: string
  text: string
  by: string
  byName: string
  reviewer: boolean
  at: string
  replies: Reply[]
  resolved: { by: string; byName: string; at: string } | null
}

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

export const listComments = (sheetId?: string) => api<Comment[]>(`/comments${sheetId ? `?sheet=${encodeURIComponent(sheetId)}` : ''}`)
export const addComment = (sheetId: string, text: string, caseId?: string) => api<Comment>('/comments', json('POST', { sheetId, caseId, text }))
export const replyComment = (id: string, text: string) => api<Comment>(`/comments/${encodeURIComponent(id)}/replies`, json('POST', { text }))
export const resolveComment = (id: string, resolved: boolean) => api<Comment>(`/comments/${encodeURIComponent(id)}`, json('PATCH', { resolved }))

/** "5 min ago", "3 h ago", "12 Dec". */
export function when(at: string): string {
  const ms = Date.now() - Date.parse(at)
  if (ms < 60_000) return 'just now'
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)} min ago`
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)} h ago`
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}
