import { readIfExists, type RemoteFs } from './storage/remoteFs.ts'
import { StorageError } from './storage/connect.ts'

/**
 * QA sheets on SFTP:
 *   <base>/sheets/<id>/sheet.json          the sheet (screenshots referenced, not inlined)
 *   <base>/sheets/<id>/images/<evId>.png   one file per screenshot
 *   <base>/exports/<STCD_….xlsx>           every generated workbook
 *
 * The server refuses to rename folders, so nothing here relies on rename. Deleting a sheet removes its folder.
 */

interface Evidence { id: string; name: string; dataUrl: string; width: number; height: number; file?: string }
export interface Sheet { id: string; updatedAt: string; evidence: Evidence[]; [k: string]: unknown }

export const ID = /^[A-Za-z0-9_-]{4,64}$/
export const EXPORT_NAME = /^[\w.()\- ]{1,200}\.xlsx$/
/** A screenshot file inside a sheet folder: <evidence id>.png / .jpg */
export const IMAGE_FILE = /^[\w-]{1,80}\.(png|jpg)$/

export const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg' }

export class SheetStore {
  readonly #fs: RemoteFs
  readonly #root: string
  /** Every sheet without image data, so the home list does not re-read SFTP each time. */
  #cache: Map<string, Sheet> | null = null
  #loading: Promise<Map<string, Sheet>> | null = null
  /** One write at a time per sheet, in arrival order. */
  readonly #locks = new Map<string, Promise<unknown>>()

  /**
   * Serverless (Vercel): several short-lived copies of the API may run at once, so nothing is cached —
   * every request reads SFTP. Locally one long-running server caches the list.
   */
  readonly #fresh: boolean

  constructor(fs: RemoteFs, basePath: string, opts: { fresh?: boolean } = {}) {
    this.#fs = fs
    this.#root = basePath
    this.#fresh = !!opts.fresh
  }

  async #readOne(id: string): Promise<Sheet | undefined> {
    if (!this.#fresh) return (await this.#all()).get(id)
    const buf = await readIfExists(this.#fs, `${this.#dir(id)}/sheet.json`)
    return buf ? JSON.parse(buf.toString('utf8')) as Sheet : undefined
  }

  #dir = (id: string) => `${this.#root}/sheets/${id}`

  async #all(): Promise<Map<string, Sheet>> {
    if (this.#cache && !this.#fresh) return this.#cache
    this.#loading ??= (async () => {
      const dir = `${this.#root}/sheets`
      // Listed straight away (a round trip less); only a missing folder is created.
      const entries = await this.#fs.list(dir).catch(async (err: unknown) => {
        if (await this.#fs.exists(dir)) throw err
        await this.#fs.mkdirp(dir)
        return []
      })
      const ids = entries.filter((e) => e.isDir && ID.test(e.name)).map((e) => e.name)
      const map = new Map<string, Sheet>()
      // Up to 16 reads in flight on the one SFTP connection (a new one starts as soon as one finishes).
      let next = 0
      await Promise.all(Array.from({ length: Math.min(16, ids.length) }, async () => {
        while (next < ids.length) {
          const id = ids[next++]!
          try {
            map.set(id, JSON.parse((await this.#fs.read(`${this.#dir(id)}/sheet.json`)).toString('utf8')) as Sheet)
          } catch (err) {
            // A folder without a readable sheet.json (e.g. a save cut off half-way) is skipped, not fatal.
            console.warn(`[sheets] skipped ${id}: ${(err as Error).message}`)
          }
        }
      }))
      this.#cache = map
      return map
    })().finally(() => { this.#loading = null })
    return this.#loading
  }

  async list(): Promise<Sheet[]> {
    return [...(await this.#all()).values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  /** The sheet with screenshots referenced by file; the images come one by one from `image()`. */
  meta(id: string): Promise<Sheet | undefined> {
    return this.#readOne(id)
  }

  /** One screenshot file. */
  async image(id: string, file: string): Promise<Buffer> {
    return this.#fs.read(`${this.#dir(id)}/images/${file}`)
  }

  /** Stores one screenshot before the sheet that uses it is saved. */
  async putImage(id: string, file: string, data: Buffer): Promise<void> {
    const dir = `${this.#dir(id)}/images`
    if (!(await this.#fs.exists(dir))) await this.#fs.mkdirp(dir)
    await this.#fs.writeReplace(`${dir}/${file}`, data)
  }

  /** The sheet with every screenshot inlined (local server; small sheets). */
  async get(id: string): Promise<Sheet | undefined> {
    const meta = await this.#readOne(id)
    if (!meta) return undefined
    const evidence = await Promise.all(meta.evidence.map(async (e) => {
      if (!e.file) return e
      const ext = e.file.split('.').pop() ?? 'png'
      const data = await this.#fs.read(`${this.#dir(id)}/images/${e.file}`).catch(() => null)
      return { ...e, dataUrl: data ? `data:${MIME[ext] ?? 'image/png'};base64,${data.toString('base64')}` : '' }
    }))
    return { ...meta, evidence }
  }

  /** Saves the sheet. Screenshots arriving with image data are written once; the rest are kept as they are. */
  put(sheet: Sheet): Promise<{ updatedAt: string; created: boolean }> {
    return this.#locked(sheet.id, async () => {
      const before = await this.#readOne(sheet.id)
      if (before) return this.#write(sheet, before)
      // A new sheet whose first save fails leaves no folder behind (its screenshots are sent again on the next try).
      try {
        return await this.#write(sheet, undefined)
      } catch (err) {
        await this.#fs.rmdirAll(this.#dir(sheet.id)).catch(() => undefined)
        throw err
      }
    })
  }

  async #write(sheet: Sheet, before: Sheet | undefined): Promise<{ updatedAt: string; created: boolean }> {
    const dir = this.#dir(sheet.id)
    if (!before) await this.#fs.mkdirp(`${dir}/images`)

    const known = new Map((before?.evidence ?? []).map((e) => [e.id, e]))
    const evidence: Evidence[] = []
    for (const e of sheet.evidence) {
      const m = /^data:image\/(png|jpeg);base64,(.+)$/.exec(e.dataUrl ?? '')
      if (m) {
        const file = `${e.id.replace(/[^\w-]/g, '')}.${m[1] === 'jpeg' ? 'jpg' : 'png'}`
        await this.#fs.writeReplace(`${dir}/images/${file}`, Buffer.from(m[2]!, 'base64'))
        evidence.push({ ...e, dataUrl: '', file })
      } else if (known.has(e.id)) {
        evidence.push({ ...e, dataUrl: '', file: known.get(e.id)!.file })
      } else if (e.file && IMAGE_FILE.test(e.file) && (await this.#fs.exists(`${dir}/images/${e.file}`))) {
        evidence.push({ ...e, dataUrl: '' }) // uploaded on its own just before (putImage)
      } else {
        throw new StorageError('IO', `Screenshot "${e.name}" arrived without its image. Paste it again.`)
      }
    }
    const saved: Sheet = { ...sheet, evidence }
    await this.#fs.writeReplace(`${dir}/sheet.json`, JSON.stringify(saved, null, 1))
    if (this.#cache) this.#cache.set(sheet.id, saved)

    // Screenshots removed from the sheet: delete their files (best effort).
    const keep = new Set(evidence.map((e) => e.id))
    for (const [id, e] of known) {
      if (!keep.has(id) && e.file) await this.#fs.remove(`${dir}/images/${e.file}`).catch((err: unknown) => console.warn(`[sheets] could not delete ${e.file}`, err))
    }
    return { updatedAt: saved.updatedAt, created: !before }
  }

  /**
   * Deletes the sheet: sheet.json first (from then on it is gone from every list, even if the rest fails),
   * then its screenshots, then the folders; a folder that can't be removed is logged, not reported as a failure.
   */
  remove(id: string): Promise<void> {
    return this.#locked(id, async () => {
      const dir = this.#dir(id)
      if (await this.#fs.exists(`${dir}/sheet.json`)) await this.#fs.remove(`${dir}/sheet.json`)
      this.#cache?.delete(id)
      if (await this.#fs.exists(`${dir}/images`)) {
        for (const f of await this.#fs.list(`${dir}/images`)) if (!f.isDir) await this.#fs.remove(`${dir}/images/${f.name}`)
      }
      await this.#fs.rmdirAll(dir).catch((err: unknown) => console.warn(`[sheets] ${id}: files deleted, the empty folder stays (${(err as Error).message})`))
    })
  }

  async saveExport(name: string, data: Buffer): Promise<string> {
    const dir = `${this.#root}/exports`
    if (!(await this.#fs.exists(dir))) await this.#fs.mkdirp(dir)
    await this.#fs.writeReplace(`${dir}/${name}`, data)
    return `${dir}/${name}`
  }

  /**
   * Large workbooks arrive in parts (Vercel takes at most 4.5 MB per request). Parts wait in
   * exports/.parts/; when the last one is in, they are joined into the export.
   */
  async saveExportPart(name: string, part: number, parts: number, data: Buffer): Promise<string | null> {
    if (parts === 1) return this.saveExport(name, data)
    const dir = `${this.#root}/exports/.parts`
    if (!(await this.#fs.exists(dir))) await this.#fs.mkdirp(dir)
    await this.#fs.writeReplace(`${dir}/${name}.${part}`, data)
    if (part < parts - 1) return null
    const chunks: Buffer[] = []
    for (let i = 0; i < parts; i++) chunks.push(await this.#fs.read(`${dir}/${name}.${i}`))
    const path = await this.saveExport(name, Buffer.concat(chunks))
    for (let i = 0; i < parts; i++) await this.#fs.remove(`${dir}/${name}.${i}`).catch(() => undefined)
    return path
  }

  #locked<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.#locks.get(id) ?? Promise.resolve()
    const next = prev.catch(() => undefined).then(fn)
    this.#locks.set(id, next)
    void next.finally(() => { if (this.#locks.get(id) === next) this.#locks.delete(id) }).catch(() => undefined)
    return next
  }
}
