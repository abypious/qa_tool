import { useEffect, useSyncExternalStore } from 'react'
import { api } from './store.ts'
import { OWNERS } from './types.ts'

/**
 * Who is signed in, and the people who may use the tool (their names are the owner list).
 * The server decides: only emails on the Users list can sign in.
 */

/** reviewer: someone from a client who can only read their client's sheets and comment on them. */
export type Role = 'admin' | 'member' | 'reviewer'
export interface Me { email: string; name: string; role: Role; picture?: string; clients?: string[]; envs?: string[] }
export interface Person { email: string; name: string }
export interface Activity { at: string; action: string; target?: string; sheetId?: string; count?: number }
export interface UserRow extends Person { role: Role; clients?: string[]; envs?: string[]; addedBy: string; addedAt: string; lastLogin?: string; lastActivity: Activity | null }

interface AuthState { me: Me | null | undefined; people: Person[] }
let state: AuthState = { me: undefined, people: [] }
const listeners = new Set<() => void>()
const set = (next: Partial<AuthState>) => { state = { ...state, ...next }; listeners.forEach((f) => f()) }
const subscribe = (f: () => void) => { listeners.add(f); return () => listeners.delete(f) }

/** Any API call that finds the session gone sends the person back to the sign-in screen. */
export const SIGN_IN_NEEDED = 'qa:sign-in-needed'
if (typeof window !== 'undefined') window.addEventListener(SIGN_IN_NEEDED, () => set({ me: null }))

async function loadPeople() {
  try { set({ people: await api<Person[]>('/people') }) } catch { /* the owner list falls back to the built-in names */ }
}

export async function loadMe(): Promise<void> {
  try {
    const me = await api<Me | { signedIn: false }>('/auth/me')
    if (!('email' in me)) { set({ me: null }); return }
    set({ me })
    if (me.role !== 'reviewer') void loadPeople()
  } catch (e) {
    if (/sign in/i.test((e as Error).message)) set({ me: null })
    else throw e
  }
}

export async function signInWithGoogle(credential: string): Promise<void> {
  const me = await api<Me>('/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ credential }) })
  set({ me })
  if (me.role !== 'reviewer') void loadPeople()
}

export async function signOut(): Promise<void> {
  await api('/auth/logout', { method: 'POST' }).catch(() => undefined)
  window.dispatchEvent(new Event(SIGN_IN_NEEDED)) // also clears the Drive token (drive.ts)
}

export function useMe(): Me | null | undefined {
  return useSyncExternalStore(subscribe, () => state.me)
}

export const currentUser = () => state.me ?? null

/** Owner names: the people on the Users list (the built-in names until it has loaded). */
export const ownerNames = (): string[] => (state.people.length ? state.people.map((p) => p.name) : [...OWNERS])

export function useOwnerNames(): string[] {
  const people = useSyncExternalStore(subscribe, () => state.people)
  useEffect(() => { if (state.me && !state.people.length) void loadPeople() }, [])
  return people.length ? people.map((p) => p.name) : [...OWNERS]
}

/** The default owner of something new: the signed-in person. */
export const myName = (): string => state.me?.name || ownerNames()[0] || ''

// ───────── Users page (admins) ─────────

export const listUsers = () => api<{ version: number; users: UserRow[] }>('/users')

export async function saveUser(u: { email: string; name: string; role: Role; clients?: string[]; envs?: string[] }) {
  await api('/users', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(u) })
  await loadPeople()
  if (state.me && u.email.trim().toLowerCase() === state.me.email) set({ me: { ...state.me, name: u.name.trim(), role: u.role } })
}

export async function removeUser(email: string) {
  await api(`/users/${encodeURIComponent(email)}`, { method: 'DELETE' })
  await loadPeople()
}

export const userActivity = (email: string) => api<Activity[]>(`/users/${encodeURIComponent(email)}/activity`)
