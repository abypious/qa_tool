import type { QaDoc } from './types.ts'

/** QA sheets are kept in the browser (IndexedDB): screenshots are too big for localStorage. */

const DB = 'qa-tool'
const STORE = 'docs'

// One connection for the page, so a save started while the tab is closing begins at once.
let conn: Promise<IDBDatabase> | null = null
function open(): Promise<IDBDatabase> {
  conn ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => { conn = null; reject(new Error(`Could not open local storage: ${req.error?.message ?? 'unknown error'}`)) }
  })
  return conn
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(new Error(`Local storage error: ${req.error?.message ?? 'unknown error'}`))
  })
}

export const listDocs = async () => (await tx<QaDoc[]>('readonly', (s) => s.getAll())).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

/**
 * Closing the tab can cut off an IndexedDB write, so on close we also keep a synchronous backup in
 * localStorage (text only; screenshots are already in IndexedDB) and use it if it is newer.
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
  const doc = await tx<QaDoc | undefined>('readonly', (s) => s.get(id))
  const raw = localStorage.getItem(backupKey(id))
  if (!raw) return doc
  localStorage.removeItem(backupKey(id))
  let backup: QaDoc
  try { backup = JSON.parse(raw) as QaDoc } catch { return doc }
  if (doc && backup.updatedAt <= doc.updatedAt) return doc
  const images = new Map((doc?.evidence ?? []).map((e) => [e.id, e]))
  const evidence = backup.evidence.map((e) => images.get(e.id)).filter((e): e is NonNullable<typeof e> => !!e)
  const have = new Set(evidence.map((e) => e.id))
  const merged: QaDoc = { ...backup, evidence, steps: backup.steps.map((s) => ({ ...s, cases: s.cases.map((c) => ({ ...c, evidence: c.evidence.filter((x) => have.has(x)) })) })) }
  await saveDoc(merged)
  return merged
}
export const saveDoc = (doc: QaDoc) => tx('readwrite', (s) => s.put(doc))
export const deleteDoc = (id: string) => tx('readwrite', (s) => s.delete(id))
