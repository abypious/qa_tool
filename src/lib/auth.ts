import { useEffect, useSyncExternalStore } from 'react'
import { api } from './store.ts'
import { OWNERS } from './types.ts'

/**
 * Who is signed in, and the people who may use the tool (their names are the owner list).
 * The server decides: only emails on the Users list can sign in.
 */

/** reviewer: someone from a client who can only read their client's sheets and comment on them. */
export type Role = 'admin' | 'member' | 'reviewer'
export interface Me { email: string; name: string; role: Role; picture?: string; clients?: string[]; envs?: string[]; avatar?: string }
export interface Person { email: string; name: string; avatar?: string }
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

// ───────── Access requests ─────────

export interface AccessRequest { email: string; name: string; reason: string; at: string }
/** After a Google sign-in that is not on the list: who they are (from Google) and their open request, if any. */
export type AccessPass = { pass: false } | { pass: true; email: string; name: string; request: AccessRequest | null }

export const accessPass = () => api<AccessPass>('/access/request')
export const sendAccessRequest = (name: string, reason: string) =>
  api<AccessRequest>('/access/request', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, reason }) })
export const listAccessRequests = () => api<AccessRequest[]>('/access/requests')
export const declineAccessRequest = (email: string) => api(`/access/requests/${encodeURIComponent(email)}`, { method: 'DELETE' })

// ───────── Your own profile ─────────

export interface MyProfile extends Me {
  /** Name of the admin who added you ('server settings' for ADMIN_EMAILS). */
  addedBy: string
  addedAt: string
  lastLogin: string | null
  /** Admin through the server's ADMIN_EMAILS: cannot be deleted from the Profile page. */
  fixedAdmin: boolean
  /** Comments and replies you wrote. */
  comments: number
  activity: Activity[]
}
export const loadProfile = () => api<MyProfile>('/me')

/** Your picture (one of lib/avatars.ts); shown at once everywhere. */
export async function setMyAvatar(avatar: string): Promise<void> {
  await api('/me/avatar', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ avatar }) })
  if (state.me) set({ me: { ...state.me, avatar }, people: state.people.map((p) => (p.email === state.me!.email ? { ...p, avatar } : p)) })
}

/** Shown once on the sign-in screen after you deleted your details. */
export const LOGIN_NOTICE = 'qa.loginNotice'

/** Deletes your details (type your email to confirm); you are signed out. */
export async function deleteMyDetails(confirm: string): Promise<void> {
  await api('/me', { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirm }) })
  try { sessionStorage.setItem(LOGIN_NOTICE, 'Your details were deleted from the QA Tool and you were signed out.') } catch { /* private mode */ }
  window.dispatchEvent(new Event(SIGN_IN_NEEDED)) // signed-out screen; also forgets the Drive token
}
