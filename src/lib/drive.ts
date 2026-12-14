/**
 * "Sign in with Google" + save to Drive, straight from the browser.
 *
 * Uses Google Identity Services with the drive.file scope: the app can only see files it created,
 * not the rest of your Drive. The .xlsx is uploaded with conversion, so it becomes a real Google Sheet.
 * Saving again updates the same file, so the shared link stays the same.
 */

const CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() ?? ''
const SCOPE = 'https://www.googleapis.com/auth/drive.file'

export const driveConfigured = () => CLIENT_ID !== ''

interface TokenResponse { access_token?: string; expires_in?: number; error?: string; error_description?: string }
interface TokenClient { requestAccessToken: (o?: { prompt?: string }) => void }
declare global {
  interface Window {
    google?: { accounts: { oauth2: { initTokenClient: (c: { client_id: string; scope: string; callback: (r: TokenResponse) => void; error_callback?: (e: { type: string; message?: string }) => void }) => TokenClient } } }
  }
}

let token: { value: string; expires: number } | null = null
let gisLoading: Promise<void> | null = null

function loadGis(): Promise<void> {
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

export async function signIn(): Promise<string> {
  if (!CLIENT_ID) throw new Error('Google sign-in is not set up. Add VITE_GOOGLE_CLIENT_ID to the .env file (see README).')
  if (isSignedIn()) return token!.value
  await loadGis()
  return new Promise((resolve, reject) => {
    const client = window.google!.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: SCOPE,
      callback: (r) => {
        if (!r.access_token) return reject(new Error(r.error_description || r.error || 'Google sign-in failed.'))
        token = { value: r.access_token, expires: Date.now() + ((r.expires_in ?? 3600) - 60) * 1000 }
        resolve(r.access_token)
      },
      error_callback: (e) => reject(new Error(e.type === 'popup_closed' ? 'Sign-in window was closed.' : e.message || 'Google sign-in failed.')),
    })
    client.requestAccessToken()
  })
}

export function signOut() { token = null }

/** Uploads the workbook as a Google Sheet (creates it, or replaces the content of `fileId`). */
export async function saveToDrive(xlsx: Blob, name: string, fileId?: string): Promise<{ fileId: string; link: string }> {
  const access = await signIn()
  const meta: Record<string, string> = { name, mimeType: 'application/vnd.google-apps.spreadsheet' }
  const body = new FormData()
  body.append('metadata', new Blob([JSON.stringify(fileId ? { name } : meta)], { type: 'application/json' }))
  body.append('file', xlsx)
  const url = fileId
    ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(fileId)}?uploadType=multipart&fields=id,webViewLink`
    : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink'
  const res = await fetch(url, { method: fileId ? 'PATCH' : 'POST', headers: { Authorization: `Bearer ${access}` }, body })
  if (res.status === 404 && fileId) return saveToDrive(xlsx, name) // deleted in Drive: create a new one
  if (res.status === 401) { token = null; throw new Error('Google sign-in expired. Click Save again to sign in.') }
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`Google Drive refused the upload (${res.status}). ${text.slice(0, 200)}`)
  }
  const j = (await res.json()) as { id: string; webViewLink?: string }
  return { fileId: j.id, link: j.webViewLink ?? `https://docs.google.com/spreadsheets/d/${j.id}/edit` }
}
