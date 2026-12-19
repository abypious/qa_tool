import { readIfExists, type RemoteFs } from './storage/remoteFs.ts'
import { StorageError } from './storage/connect.ts'

/**
 * The shared step library, kept apart in two files:
 *  - <base>/library.json: the team's own entries (anyone on the team edits them).
 *  - <base>/library-defaults.json: admins' edits of the default (standard) steps. A default step not in
 *    this file is the one built into the app; removing its edit puts the app's version back.
 * Everyone using the tool sees the same lists.
 */

const GROUPS = ['Authentication', 'Source', 'Destination', 'Checks', 'Other']
const API_LABELS = ['API URL', 'SFTP connection', 'DB connection', '']
const TEST_TYPES = ['Positive', 'Negative', 'Validation']
const STATUSES = ['', 'Passed', 'Partially passed', 'Failed']
const PRESET_ID = /^[\w-]{1,64}$/

export interface LibraryCase { tcId: string; input: string; expected: string; testType: string; actual?: string; status?: string }
export interface LibraryEntry {
  id: string
  name: string
  title: string
  group: string
  description: string
  apiLabel: string
  apiDefault: string
  cases: LibraryCase[]
  extras: LibraryCase[]
  numbered: boolean
  owner: string
  updatedAt: string
}
export interface Library {
  /** Bumped on every save; a save based on an older version is refused (someone else saved first). */
  version: number
  presets: LibraryEntry[]
}

const str = (v: unknown, max: number) => String(v ?? '').slice(0, max)

function cleanCase(raw: unknown): LibraryCase | null {
  const r = (raw ?? {}) as Record<string, unknown>
  const c: LibraryCase = { tcId: str(r.tcId, 60).trim(), input: str(r.input, 4000), expected: str(r.expected, 4000), testType: TEST_TYPES.includes(String(r.testType)) ? String(r.testType) : 'Validation' }
  if (r.actual) c.actual = str(r.actual, 8000)
  if (r.status && STATUSES.includes(String(r.status))) c.status = String(r.status)
  return c.tcId || c.input.trim() || c.expected.trim() ? c : null
}

export function cleanEntry(raw: unknown): LibraryEntry {
  const r = (raw ?? {}) as Record<string, unknown>
  const id = String(r.id ?? '')
  const name = str(r.name, 80).trim()
  const title = str(r.title, 60).trim()
  if (!PRESET_ID.test(id)) throw new StorageError('IO', 'A library entry has a bad id.')
  if (!name || !title) throw new StorageError('IO', 'Every library entry needs a name and a step label.')
  const group = GROUPS.includes(String(r.group)) ? String(r.group) : 'Source'
  const cases = (Array.isArray(r.cases) ? r.cases : []).map(cleanCase).filter((c): c is LibraryCase => !!c)
  const extras = (Array.isArray(r.extras) ? r.extras : []).map(cleanCase).filter((c): c is LibraryCase => !!c)
  if (!cases.length) throw new StorageError('IO', `“${name}” needs at least one test case.`)
  return {
    id, name, title, group,
    description: str(r.description, 300).trim(),
    apiLabel: API_LABELS.includes(String(r.apiLabel ?? '')) ? String(r.apiLabel ?? '') : '',
    apiDefault: str(r.apiDefault, 2000).trim(),
    cases, extras,
    numbered: group !== 'Checks',
    owner: str(r.owner, 80).trim(),
    updatedAt: str(r.updatedAt, 40) || new Date().toISOString(),
  }
}

export class LibraryStore {
  readonly #fs: RemoteFs
  readonly #path: string
  readonly #fresh: boolean
  #cache: Library | null = null
  #lock: Promise<unknown> = Promise.resolve()

  constructor(fs: RemoteFs, basePath: string, opts: { fresh?: boolean; file?: string } = {}) {
    this.#fs = fs
    this.#path = `${basePath}/${opts.file ?? 'library.json'}`
    this.#fresh = !!opts.fresh
  }

  /** version 0 = never saved: the app then shows its starting team entries. */
  async get(): Promise<Library> {
    if (this.#cache && !this.#fresh) return this.#cache
    const buf = await readIfExists(this.#fs, this.#path)
    if (!buf) return { version: 0, presets: [] }
    const parsed = JSON.parse(buf.toString('utf8')) as Partial<Library>
    const presets: LibraryEntry[] = []
    for (const p of parsed.presets ?? []) {
      try { presets.push(cleanEntry(p)) } catch { /* skip a broken entry rather than lose the library */ }
    }
    this.#cache = { version: Number(parsed.version) || 0, presets }
    return this.#cache
  }

  /** Replaces the team entries if `baseVersion` is still the current one. */
  save(next: unknown[], baseVersion: number): Promise<Library> {
    const run = async () => {
      const cur = await this.get()
      if (cur.version !== baseVersion) throw new StorageError('CONFLICT', 'The step library was changed by someone else. Reload and try again.')
      const presets = next.map(cleanEntry)
      const ids = new Set<string>()
      const names = new Set<string>()
      for (const p of presets) {
        if (ids.has(p.id)) throw new StorageError('IO', `Library entry id “${p.id}” is used twice.`)
        const key = `${p.group}|${p.name.toLowerCase()}`
        if (names.has(key)) throw new StorageError('IO', `“${p.name}” is in ${p.group} twice.`)
        ids.add(p.id)
        names.add(key)
      }
      const saved: Library = { version: cur.version + 1, presets }
      await this.#fs.writeReplace(this.#path, JSON.stringify(saved, null, 1))
      this.#cache = saved
      return saved
    }
    const p = this.#lock.catch(() => undefined).then(run)
    this.#lock = p
    return p
  }
}
