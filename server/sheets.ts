import type { RemoteFs } from './storage/remoteFs.ts'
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

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg' }

export class SheetStore {
  readonly #fs: RemoteFs
  readonly #root: string
  /** Every sheet without image data, so the home list does not re-read SFTP each time. */
  #cache: Map<string, Sheet> | null = null
  #loading: Promise<Map<string, Sheet>> | null = null
  /** One write at a time per sheet, in arrival order. */
  readonly #locks = new Map<string, Promise<unknown>>()

  constructor(fs: RemoteFs, basePath: string) {
    this.#fs = fs
    this.#root = basePath
  }

  #dir = (id: string) => `${this.#root}/sheets/${id}`

  async #all(): Promise<Map<string, Sheet>> {
    if (this.#cache) return this.#cache
    this.#loading ??= (async () => {
      const dir = `${this.#root}/sheets`
      if (!(await this.#fs.exists(dir))) await this.#fs.mkdirp(dir)
      const ids = (await this.#fs.list(dir)).filter((e) => e.isDir && ID.test(e.name)).map((e) => e.name)
      const map = new Map<string, Sheet>()
      for (let i = 0; i < ids.length; i += 6) {
        await Promise.all(ids.slice(i, i + 6).map(async (id) => {
          try {
            map.set(id, JSON.parse((await this.#fs.read(`${this.#dir(id)}/sheet.json`)).toString('utf8')) as Sheet)
          } catch (err) {
            // A folder without a readable sheet.json (e.g. a save cut off half-way) is skipped, not fatal.
            console.warn(`[sheets] skipped ${id}: ${(err as Error).message}`)
          }
        }))
      }
      this.#cache = map
      return map
    })().finally(() => { this.#loading = null })
    return this.#loading
  }

  async list(): Promise<Sheet[]> {
    return [...(await this.#all()).values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  async get(id: string): Promise<Sheet | undefined> {
    const meta = (await this.#all()).get(id)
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
  put(sheet: Sheet): Promise<{ updatedAt: string }> {
    return this.#locked(sheet.id, async () => {
      const all = await this.#all()
      const before = all.get(sheet.id)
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
        } else {
          throw new StorageError('IO', `Screenshot "${e.name}" arrived without its image. Paste it again.`)
        }
      }
      const saved: Sheet = { ...sheet, evidence }
      await this.#fs.writeReplace(`${dir}/sheet.json`, JSON.stringify(saved, null, 1))
      all.set(sheet.id, saved)

      // Screenshots removed from the sheet: delete their files (best effort).
      const keep = new Set(evidence.map((e) => e.id))
      for (const [id, e] of known) {
        if (!keep.has(id) && e.file) await this.#fs.remove(`${dir}/images/${e.file}`).catch((err: unknown) => console.warn(`[sheets] could not delete ${e.file}`, err))
      }
      return { updatedAt: saved.updatedAt }
    })
  }

  remove(id: string): Promise<void> {
    return this.#locked(id, async () => {
      await this.#fs.rmdirAll(this.#dir(id))
      this.#cache?.delete(id)
    })
  }

  async saveExport(name: string, data: Buffer): Promise<string> {
    const dir = `${this.#root}/exports`
    if (!(await this.#fs.exists(dir))) await this.#fs.mkdirp(dir)
    await this.#fs.writeReplace(`${dir}/${name}`, data)
    return `${dir}/${name}`
  }

  #locked<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.#locks.get(id) ?? Promise.resolve()
    const next = prev.catch(() => undefined).then(fn)
    this.#locks.set(id, next)
    void next.finally(() => { if (this.#locks.get(id) === next) this.#locks.delete(id) }).catch(() => undefined)
    return next
  }
}
