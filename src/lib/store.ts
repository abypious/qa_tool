import type { Evidence, QaDoc } from './types.ts'

/**
 * QA sheets are stored on the team SFTP folder through the API (server/app.ts).
 * Every request stays small (Vercel accepts at most 4.5 MB): screenshots go up and come down one
 * file at a time, the sheet itself is sent as text, and exports are sent in parts.
 */

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, init)
  } catch {
    throw new Error('The QA Tool server is not reachable. Check your connection (locally: start it with “npm run dev”).')
  }
  if (res.status === 502 && !res.headers.get('content-type')?.includes('json')) throw new Error('The QA Tool server is not reachable. Check your connection (locally: start it with “npm run dev”).')
  if (res.status === 413) throw new Error('That was too large for the server to accept in one request.')
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string; signIn?: boolean } | null
    // Session expired or the person was removed: back to the sign-in screen (see auth.ts).
    if (res.status === 401 && body?.signIn) window.dispatchEvent(new Event('qa:sign-in-needed'))
    throw new Error(body?.message ?? `Server error ${res.status}.`)
  }
  return (res.status === 204 ? undefined : await res.json()) as T
}

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

/** Screenshot ids the server already has, per sheet. */
const uploaded = new Map<string, Set<string>>()
const markUploaded = (doc: QaDoc) => uploaded.set(doc.id, new Set(doc.evidence.map((e) => e.id)))

export const storageInfo = () => api<{ storage: string; healthy: boolean }>('/health')

export const listDocs = () => api<QaDoc[]>('/sheets')

/** Runs `fn` over `items`, at most `n` at a time. */
async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]!) }
  }))
  return out
}

const imageFile = (e: Evidence) => `${e.id.replace(/[^\w-]/g, '')}.${/^data:image\/jpe?g/.test(e.dataUrl) ? 'jpg' : 'png'}`

async function uploadImage(docId: string, e: Evidence): Promise<string> {
  const file = imageFile(e)
  const body = await (await fetch(e.dataUrl)).blob()
  await api(`/sheets/${docId}/images/${file}`, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body })
  return file
}

async function downloadImage(docId: string, e: Evidence): Promise<Evidence> {
  if (!e.file) return e
  const res = await fetch(`/api/sheets/${docId}/images/${e.file}`)
  if (!res.ok) return e // missing on the server: shown as an empty screenshot, like before
  const blob = await res.blob()
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result as string)
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })
  return { ...e, dataUrl }
}

/** Downloads the screenshots still without a picture, a few at a time, handing over each as it arrives. */
export async function loadImages(docId: string, evidence: Evidence[], onImage: (e: Evidence) => void): Promise<void> {
  await pool(evidence.filter((e) => !e.dataUrl && e.file), 6, async (e) => {
    const got = await downloadImage(docId, e).catch(() => e)
    onImage(got)
  })
}

/** Last sheet list seen in this browser: shown at once next time while the fresh one loads. */
const LIST_CACHE = 'qa.sheetList'
export function cachedDocs(): QaDoc[] | null {
  try { return JSON.parse(localStorage.getItem(LIST_CACHE) ?? 'null') as QaDoc[] | null } catch { return null }
}
export async function listDocsFresh(): Promise<QaDoc[]> {
  const list = await listDocs()
  try { localStorage.setItem(LIST_CACHE, JSON.stringify(list)) } catch { /* full: just not cached */ }
  return list
}

/** Saves run one after another, so an older save can never overwrite a newer one. */
let queue: Promise<unknown> = Promise.resolve()
export function saveDoc(doc: QaDoc): Promise<void> {
  const run = async () => {
    const have = uploaded.get(doc.id) ?? new Set<string>()
    const fresh = doc.evidence.filter((e) => !have.has(e.id) && e.dataUrl)
    const files = new Map(await pool(fresh, 4, async (e) => [e.id, await uploadImage(doc.id, e)] as const))
    const body: QaDoc = {
      ...doc,
      evidence: doc.evidence.map((e) => ({ ...e, dataUrl: '', ...(files.has(e.id) ? { file: files.get(e.id) } : {}) })),
    }
    await api(`/sheets/${doc.id}`, json('PUT', body))
    markUploaded(doc)
  }
  const p = queue.catch(() => undefined).then(run)
  queue = p
  return p
}

export async function deleteDoc(id: string) {
  await api(`/sheets/${id}`, { method: 'DELETE' })
  uploaded.delete(id)
}

const PART = 3.5 * 1024 * 1024

/** Keeps a copy of every generated workbook in the SFTP exports folder (sent in parts of 3.5 MB). */
export async function saveExport(fileName: string, xlsx: Blob): Promise<string> {
  const parts = Math.max(1, Math.ceil(xlsx.size / PART))
  let path = ''
  for (let i = 0; i < parts; i++) {
    const r = await api<{ path: string | null }>(`/exports/${encodeURIComponent(fileName)}?part=${i}&parts=${parts}`, {
      method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: xlsx.slice(i * PART, (i + 1) * PART),
    })
    if (r.path) path = r.path
  }
  return path
}

/**
 * Closing the tab can cut off the last save, so on close we also keep a synchronous backup in
 * localStorage (text only; screenshots are already on the server) and use it if it is newer.
 */
const backupKey = (id: string) => `qa-tool-backup:${id}`
export function backupSync(doc: QaDoc) {
  try {
    localStorage.setItem(backupKey(doc.id), JSON.stringify({ ...doc, evidence: doc.evidence.map((e) => ({ ...e, dataUrl: '' })) }))
  } catch {
    // Storage full: the normal save is still running, nothing more we can do while the tab closes.
  }
}

/**
 * A QA sheet with its screenshots. lazyImages: comes back as soon as the text is there; the screenshots
 * have no picture yet (dataUrl '') and come in with loadImages, so the sheet opens without waiting for them.
 */
export async function getDoc(id: string, opts: { lazyImages?: boolean } = {}): Promise<QaDoc | undefined> {
  let doc: QaDoc | undefined
  try {
    doc = await api<QaDoc>(`/sheets/${id}?images=0`)
    const meta = doc
    if (!opts.lazyImages) doc = { ...meta, evidence: await pool(meta.evidence, 6, (e) => downloadImage(id, e)) }
  } catch (e) {
    if (!/not found/i.test((e as Error).message)) throw e
  }
  if (doc) markUploaded(doc)
  const raw = localStorage.getItem(backupKey(id))
  if (!raw) return doc
  let backup: QaDoc
  try { backup = JSON.parse(raw) as QaDoc } catch { localStorage.removeItem(backupKey(id)); return doc }
  if (doc && backup.updatedAt <= doc.updatedAt) { localStorage.removeItem(backupKey(id)); return doc }
  const images = new Map((doc?.evidence ?? []).map((e) => [e.id, e]))
  const evidence = backup.evidence.map((e) => images.get(e.id)).filter((e): e is NonNullable<typeof e> => !!e)
  const have = new Set(evidence.map((e) => e.id))
  const merged: QaDoc = { ...backup, evidence, steps: backup.steps.map((s) => ({ ...s, cases: s.cases.map((c) => ({ ...c, evidence: c.evidence.filter((x) => have.has(x)) })) })) }
  await saveDoc(merged)
  localStorage.removeItem(backupKey(id))
  return merged
}

// ───────── Sheets from the first version, which kept them in this browser (IndexedDB) ─────────

function openLocal(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    const req = indexedDB.open('qa-tool', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('docs', { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => resolve(null)
  })
}

export async function listLocalDocs(): Promise<QaDoc[]> {
  const db = await openLocal()
  if (!db) return []
  return new Promise((resolve) => {
    const req = db.transaction('docs', 'readonly').objectStore('docs').getAll()
    req.onsuccess = () => resolve(req.result as QaDoc[])
    req.onerror = () => resolve([])
  })
}

/** Uploads every browser-only sheet to the server, then removes it from the browser. */
export async function moveLocalDocsToServer(): Promise<number> {
  const docs = await listLocalDocs()
  const db = await openLocal()
  for (const d of docs) {
    await saveDoc(d)
    await new Promise<void>((resolve, reject) => {
      const req = db!.transaction('docs', 'readwrite').objectStore('docs').delete(d.id)
      req.onsuccess = () => resolve()
      req.onerror = () => reject(new Error(`Uploaded “${d.interfaceName}”, but could not remove it from this browser.`))
    })
  }
  return docs.length
}
