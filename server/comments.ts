import { randomBytes } from 'node:crypto'
import type { RemoteFs } from './storage/remoteFs.ts'
import { StorageError } from './storage/connect.ts'

/**
 * Review comments on QA sheets, kept in <base>/comments.json. Client reviewers write them on their
 * client's sheets; the team answers and resolves them on the Resolver page.
 */

export interface Reply { id: string; by: string; byName: string; reviewer: boolean; at: string; text: string }
export interface Comment {
  id: string
  sheetId: string
  /** Sheet name when the comment was made, so the list reads well even if the sheet is gone. */
  sheetName: string
  client: string
  /** The test case it is about (empty: about the whole sheet). */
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
interface CommentFile { version: number; comments: Comment[] }

const MAX_TEXT = 4000
const cleanText = (t: unknown) => {
  const s = String(t ?? '').replace(/\r\n/g, '\n').trim()
  if (!s) throw new StorageError('IO', 'Write something first.')
  if (s.length > MAX_TEXT) throw new StorageError('IO', `A comment can be at most ${MAX_TEXT} characters.`)
  return s
}
/** Shown instead of the name of someone who deleted their details. */
export const FORMER = 'Former user'
const newId = () => randomBytes(9).toString('base64url')

export class CommentStore {
  readonly #fs: RemoteFs
  readonly #path: string
  #lock: Promise<unknown> = Promise.resolve()

  constructor(fs: RemoteFs, basePath: string) {
    this.#fs = fs
    this.#path = `${basePath}/comments.json`
  }

  /** Read on every call: other copies of the server (serverless) may have written since. */
  async #read(): Promise<CommentFile> {
    try {
      const raw = JSON.parse((await this.#fs.read(this.#path)).toString('utf8')) as Partial<CommentFile>
      return { version: Number(raw.version) || 0, comments: Array.isArray(raw.comments) ? raw.comments : [] }
    } catch {
      if (await this.#fs.exists(this.#path)) throw new StorageError('IO', 'The comments file could not be read.')
      return { version: 0, comments: [] }
    }
  }

  async list(filter: (c: Comment) => boolean = () => true): Promise<Comment[]> {
    return (await this.#read()).comments.filter(filter)
  }

  async find(id: string): Promise<Comment | undefined> {
    return (await this.#read()).comments.find((c) => c.id === id)
  }

  #change<T>(fn: (comments: Comment[]) => T): Promise<T> {
    const run = async () => {
      const cur = await this.#read()
      const out = fn(cur.comments)
      await this.#fs.writeReplace(this.#path, JSON.stringify({ version: cur.version + 1, comments: cur.comments }))
      return out
    }
    const p = this.#lock.catch(() => undefined).then(run)
    this.#lock = p
    return p
  }

  add(input: { sheetId: string; sheetName: string; client: string; caseId?: string; tcId?: string; text: string }, who: { email: string; name: string; reviewer: boolean }): Promise<Comment> {
    const c: Comment = {
      id: newId(), sheetId: input.sheetId, sheetName: input.sheetName.slice(0, 200), client: input.client.slice(0, 120),
      caseId: String(input.caseId ?? '').slice(0, 80), tcId: String(input.tcId ?? '').slice(0, 80), text: cleanText(input.text),
      by: who.email, byName: who.name, reviewer: who.reviewer, at: new Date().toISOString(), replies: [], resolved: null,
    }
    return this.#change((list) => { list.push(c); return c })
  }

  reply(id: string, text: string, who: { email: string; name: string; reviewer: boolean }): Promise<Comment> {
    const t = cleanText(text)
    return this.#change((list) => {
      const c = list.find((x) => x.id === id)
      if (!c) throw new StorageError('NOT_FOUND', 'That comment is no longer there.')
      c.replies.push({ id: newId(), by: who.email, byName: who.name, reviewer: who.reviewer, at: new Date().toISOString(), text: t })
      // A new answer from the reviewer opens the thread again.
      if (who.reviewer) c.resolved = null
      return c
    })
  }

  /**
   * A person deleted their details: their comments and replies stay (the thread still makes sense) but
   * no longer say who wrote them. Returns how many entries were changed.
   */
  async forget(email: string): Promise<number> {
    const mine = (by: string) => by.trim().toLowerCase() === email.trim().toLowerCase()
    const touches = (c: Comment) => mine(c.by) || c.replies.some((r) => mine(r.by)) || (c.resolved && mine(c.resolved.by))
    if (!(await this.#read()).comments.some(touches)) return 0
    return this.#change((list) => {
      let n = 0
      for (const c of list) {
        if (mine(c.by)) { c.by = ''; c.byName = FORMER; n++ }
        for (const r of c.replies) if (mine(r.by)) { r.by = ''; r.byName = FORMER; n++ }
        if (c.resolved && mine(c.resolved.by)) { c.resolved = { ...c.resolved, by: '', byName: FORMER }; n++ }
      }
      return n
    })
  }

  setResolved(id: string, resolved: boolean, who: { email: string; name: string }): Promise<Comment> {
    return this.#change((list) => {
      const c = list.find((x) => x.id === id)
      if (!c) throw new StorageError('NOT_FOUND', 'That comment is no longer there.')
      c.resolved = resolved ? { by: who.email, byName: who.name, at: new Date().toISOString() } : null
      return c
    })
  }
}
