/**
 * "Sign in with Google" + save to Drive, straight from the browser.
 *
 * Uses Google Identity Services with the drive.file scope: the app can only see files it created,
 * not the rest of your Drive. The .xlsx is uploaded with conversion, so it becomes a real Google Sheet.
 * Saving again updates the same file, so the shared link stays the same.
 */

import { TEAM_CLIENT_ID } from './googleClient.ts'
import { currentUser } from './auth.ts'
import type { SheetLink } from './exportXlsx.ts'
import { api } from './store.ts'

/** VITE_GOOGLE_CLIENT_ID overrides the team's client (see googleClient.ts). */
export const CLIENT_ID = ((import.meta as { env?: Record<string, string | undefined> }).env?.VITE_GOOGLE_CLIENT_ID ?? "").trim() || TEAM_CLIENT_ID
const SCOPE = 'https://www.googleapis.com/auth/drive.file'

export const driveConfigured = () => CLIENT_ID !== ''

interface TokenResponse { access_token?: string; expires_in?: number; error?: string; error_description?: string }
interface TokenClient { requestAccessToken: (o?: { prompt?: string }) => void }
declare global {
  interface Window {
    google?: {
      accounts: {
        oauth2: { initTokenClient: (c: { client_id: string; scope: string; login_hint?: string; callback: (r: TokenResponse) => void; error_callback?: (e: { type: string; message?: string }) => void }) => TokenClient }
        id: {
          initialize: (c: { client_id: string; callback: (r: { credential?: string }) => void; auto_select?: boolean; ux_mode?: 'popup' | 'redirect' }) => void
          renderButton: (el: HTMLElement, o: Record<string, unknown>) => void
          disableAutoSelect: () => void
        }
      }
    }
  }
}

let token: { value: string; expires: number } | null = null
let gisLoading: Promise<void> | null = null

export function loadGis(): Promise<void> {
  if (window.google?.accounts) return Promise.resolve()
  gisLoading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = 'https://accounts.google.com/gsi/client'
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => { gisLoading = null; reject(new Error('Could not load Google sign-in. Check your internet connection.')) }
    document.head.appendChild(s)
  })
  return gisLoading
}

export const isSignedIn = () => !!token && token.expires > Date.now()

/**
 * Drive access without any Google window: when the server keeps the permission given at sign-in
 * (redirect sign-in), it hands out a fresh one-hour token. Resolves true when a token is ready.
 */
let preload: Promise<boolean> | null = null
export function preloadDriveToken(): Promise<boolean> {
  if (isSignedIn()) return Promise.resolve(true)
  preload ??= api<{ access_token: string; expires_in: number }>('/drive/token')
    .then((t) => { token = { value: t.access_token, expires: Date.now() + (t.expires_in - 60) * 1000 }; return true })
    .catch(() => false)
    .finally(() => { preload = null })
  return preload
}
// Signed out of the QA Tool: forget the Drive token too.
if (typeof window !== 'undefined') window.addEventListener('qa:sign-in-needed', () => { token = null })

export async function signIn(): Promise<string> {
  if (!CLIENT_ID) throw new Error('Google sign-in is not set up (no Google Client ID).')
  if (isSignedIn()) return token!.value
  if (await preloadDriveToken()) return token!.value
  await loadGis()
  return new Promise((resolve, reject) => {
    const client = window.google!.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: SCOPE,
      // Same Google account as the one signed in to the QA Tool.
      ...(currentUser()?.email ? { login_hint: currentUser()!.email } : {}),
      callback: (r) => {
        if (!r.access_token) return reject(new Error(r.error_description || r.error || 'Google sign-in failed.'))
        token = { value: r.access_token, expires: Date.now() + ((r.expires_in ?? 3600) - 60) * 1000 }
        resolve(r.access_token)
      },
      error_callback: (e) => reject(new Error(e.type === 'popup_closed' ? 'Sign-in window was closed.' : e.message || 'Google sign-in failed.')),
    })
    // No account chooser: the account signed in to the QA Tool (login_hint) is used.
    client.requestAccessToken({ prompt: '' })
  })
}

export function signOut() { token = null }

/**
 * Uploads the workbook as a Google Sheet (creates it, or replaces the content of `fileId`), then sets the
 * links between its tabs. `warning`: the sheet is there but the links could not be set.
 */
export async function saveToDrive(xlsx: Blob, name: string, fileId?: string, links: SheetLink[] = []): Promise<{ fileId: string; link: string; warning?: string }> {
  const access = await signIn()
  const meta: Record<string, string> = { name, mimeType: 'application/vnd.google-apps.spreadsheet' }
  const body = new FormData()
  body.append('metadata', new Blob([JSON.stringify(fileId ? { name } : meta)], { type: 'application/json' }))
  body.append('file', xlsx)
  const url = fileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=multipart&fields=id,webViewLink`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink'
  const res = await fetch(url, { method: fileId ? 'PATCH' : 'POST', headers: { Authorization: `Bearer ${access}` }, body })
  if (res.status === 404 && fileId) return saveToDrive(xlsx, name, undefined, links) // deleted in Drive: create a new one
  if (res.status === 401) { token = null; throw new Error('Google sign-in expired. Click Save again to sign in.') }
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`Google Drive refused the upload (${res.status}). ${text.slice(0, 200)}`)
  }
  const j = (await res.json()) as { id: string; webViewLink?: string }
  const warning = links.length ? await setTabLinks(j.id, links, access).catch((e: Error) => e.message) : undefined
  return { fileId: j.id, link: j.webViewLink ?? `https://docs.google.com/spreadsheets/d/${j.id}/edit`, ...(warning ? { warning } : {}) }
}

const LINK_BLUE = { red: 0.067, green: 0.333, blue: 0.8 }
const BLACK = { red: 0, green: 0, blue: 0 }

/**
 * Google's .xlsx conversion turns links between tabs into bare "#gid=…" text. Rewrite those cells:
 * same text, and only the tab name ("Sheet6", "← back to Sheet1") is a link to that tab.
 * Uses the Google Sheets API, which `drive.file` allows on the sheets this app created.
 * Returns a warning when it could not, else undefined.
 */
export async function setTabLinks(spreadsheetId: string, links: SheetLink[], access: string): Promise<string | undefined> {
  const api = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}`
  const auth = { Authorization: `Bearer ${access}` }
  const meta = await fetch(`${api}?fields=sheets.properties(sheetId,title)`, { headers: auth })
  if (!meta.ok) return sheetsApiProblem(meta.status, await meta.text())
  const gid = new Map(((await meta.json()) as { sheets: { properties: { sheetId: number; title: string } }[] }).sheets.map((x) => [x.properties.title, x.properties.sheetId]))
  const url = (to: string, cell: string) => `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit?gid=${gid.get(to)}#gid=${gid.get(to)}${cell === 'A1' ? '' : `&range=${cell}`}`

  const requests = links.filter((l) => gid.has(l.sheet) && gid.has(l.to) && l.from >= 0).map((l) => {
    const runs: { startIndex: number; format: Record<string, unknown> }[] = []
    if (l.from > 0) runs.push({ startIndex: 0, format: {} })
    runs.push({ startIndex: l.from, format: { link: { uri: url(l.to, l.toCell) }, underline: true, foregroundColorStyle: { rgbColor: LINK_BLUE } } })
    if (l.from + l.length < l.text.length) runs.push({ startIndex: l.from + l.length, format: {} })
    return {
      updateCells: {
        range: { sheetId: gid.get(l.sheet), startRowIndex: l.row - 1, endRowIndex: l.row, startColumnIndex: l.col - 1, endColumnIndex: l.col },
        // The rest of the cell in normal text; the link part blue and underlined.
        rows: [{ values: [{ userEnteredValue: { stringValue: l.text }, textFormatRuns: runs, userEnteredFormat: { textFormat: { underline: false, foregroundColorStyle: { rgbColor: BLACK } } } }] }],
        fields: 'userEnteredValue,textFormatRuns,userEnteredFormat.textFormat.underline,userEnteredFormat.textFormat.foregroundColorStyle',
      },
    }
  })
  if (!requests.length) return undefined
  const r = await fetch(`${api}:batchUpdate`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ requests }) })
  return r.ok ? undefined : sheetsApiProblem(r.status, await r.text())
}

function sheetsApiProblem(status: number, body: string): string {
  let reason = ''
  try { reason = String((JSON.parse(body) as { error?: { message?: string } }).error?.message ?? '') } catch { reason = body.slice(0, 200) }
  if (/has not been used|is disabled|SERVICE_DISABLED/i.test(body)) {
    // Google names the project it checked; point straight at its switch.
    const project = /project[ =:]*(\d{6,})/i.exec(body)?.[1] ?? CLIENT_ID.split('-')[0]
    console.warn('[drive] Google Sheets API is off for project', project, body)
    return `The links between tabs could not be set: the “Google Sheets API” is off for Google Cloud project ${project}. Turn it on at https://console.cloud.google.com/apis/library/sheets.googleapis.com?project=${project} (it can take a few minutes), then open the sheet again.`
  }
  if (/insufficient.*scope|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(body)) {
    return 'The links between tabs could not be set: Google did not give access to the sheet. Open it again and allow access when Google asks.'
  }
  console.warn('[drive] Google Sheets API refused:', status, body)
  return `The links between tabs could not be set (Google Sheets API ${status}${reason ? `: ${reason}` : ''}).`
}
