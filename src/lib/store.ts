import type { QaDoc } from './types.ts'

/**
 * QA sheets are stored on the team SFTP folder through the local API (server/main.ts).
 * Screenshots are uploaded once; later saves send only the sheet text.
 */

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, init)
  } catch {
    throw new Error('The QA Tool server is not running. Start it with “npm run dev”.')
  }
  if (res.status === 502 && !res.headers.get('content-type')?.includes('json')) throw new Error('The QA Tool server is not running. Start it with “npm run dev”.')
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null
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

/** Saves run one after another, so an older save can never overwrite a newer one. */
let queue: Promise<unknown> = Promise.resolve()
export function saveDoc(doc: QaDoc): Promise<void> {
  const run = async () => {
    const have = uploaded.get(doc.id) ?? new Set<string>()
    const body: QaDoc = { ...doc, evidence: doc.evidence.map((e) => (have.has(e.id) ? { ...e, dataUrl: '' } : e)) }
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

/** Keeps a copy of every generated workbook in the SFTP exports folder. */
export async function saveExport(fileName: string, xlsx: Blob): Promise<string> {
  const r = await api<{ path: string }>(`/exports/${encodeURIComponent(fileName)}`, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: xlsx })
  return r.path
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

export async function getDoc(id: string): Promise<QaDoc | undefined> {
  let doc: QaDoc | undefined
  try {
    doc = await api<QaDoc>(`/sheets/${id}`)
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
