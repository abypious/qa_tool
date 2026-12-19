import { describe, expect, it } from 'vitest'
import { SheetStore } from '../../server/sheets.ts'
import type { RemoteFs } from '../../server/storage/remoteFs.ts'

/** In-memory storage that keeps folders too, so leftover empty folders can be seen. */
function memFs() {
  const files = new Map<string, Buffer>()
  const dirs = new Set<string>()
  const fs: RemoteFs = {
    healthy: true,
    list: async (dir) => {
      const out = new Map<string, boolean>()
      for (const k of [...files.keys(), ...dirs]) if (k.startsWith(`${dir}/`)) { const [n, ...rest] = k.slice(dir.length + 1).split('/'); out.set(n!, rest.length > 0 || dirs.has(`${dir}/${n}`)) }
      return [...out].map(([name, isDir]) => ({ name, isDir, size: 0 }))
    },
    exists: async (p) => (files.has(p) ? 'file' : dirs.has(p) || [...files.keys()].some((k) => k.startsWith(`${p}/`)) ? 'dir' : false),
    mkdirp: async (p) => { const parts = p.split('/'); for (let i = 2; i <= parts.length; i++) dirs.add(parts.slice(0, i).join('/')) },
    read: async (p) => { const f = files.get(p); if (!f) throw new Error('missing'); return f },
    writeNew: async (p, d) => { files.set(p, Buffer.from(d)) },
    writeReplace: async (p, d) => { files.set(p, Buffer.from(d)) },
    remove: async (p) => { files.delete(p) },
    rmdirAll: async (d) => { for (const k of [...files.keys()]) if (k.startsWith(`${d}/`)) files.delete(k); for (const k of [...dirs]) if (k === d || k.startsWith(`${d}/`)) dirs.delete(k) },
    close: async () => undefined,
  }
  return { fs, files, dirs }
}
const png = 'data:image/png;base64,iVBORw0KGgo='
const sheet = (evidence: { id: string; name: string; dataUrl: string; file?: string }[]) => ({ id: 'sheet0001', updatedAt: '2026-12-19T00:00:00.000Z', evidence: evidence.map((e) => ({ width: 1, height: 1, ...e })) })

describe('sheet folders on SFTP', () => {
  it('leaves no folder behind when a new sheet’s first save fails', async () => {
    const { fs, dirs, files } = memFs()
    const store = new SheetStore(fs, '/qa', { fresh: true })
    await expect(store.put(sheet([{ id: 'e1', name: 'shot', dataUrl: '' }]))).rejects.toThrow(/without its image/)
    expect([...dirs].filter((d) => d.startsWith('/qa/sheets/'))).toEqual([])
    expect([...files.keys()]).toEqual([])
  })

  it('keeps an existing sheet’s folder when a later save fails', async () => {
    const { fs, files } = memFs()
    const store = new SheetStore(fs, '/qa', { fresh: true })
    await store.put(sheet([{ id: 'e1', name: 'shot', dataUrl: png }]))
    await expect(store.put(sheet([{ id: 'e2', name: 'other', dataUrl: '' }]))).rejects.toThrow()
    expect(files.has('/qa/sheets/sheet0001/sheet.json')).toBe(true)
    expect(files.has('/qa/sheets/sheet0001/images/e1.png')).toBe(true)
  })

  it('deletes the sheet, its screenshots and its folders', async () => {
    const { fs, files, dirs } = memFs()
    const store = new SheetStore(fs, '/qa', { fresh: true })
    await store.put(sheet([{ id: 'e1', name: 'shot', dataUrl: png }]))
    await store.remove('sheet0001')
    expect([...files.keys()]).toEqual([])
    expect([...dirs].filter((d) => d.startsWith('/qa/sheets/'))).toEqual([])
    expect(await store.list()).toEqual([])
  })

  it('still deletes the sheet when the server refuses to remove the folder', async () => {
    const { fs, files } = memFs()
    fs.rmdirAll = async () => { throw new Error('refused') }
    const store = new SheetStore(fs, '/qa', { fresh: true })
    await store.put(sheet([{ id: 'e1', name: 'shot', dataUrl: png }]))
    await store.remove('sheet0001')
    expect([...files.keys()]).toEqual([])
    expect(await store.list()).toEqual([])
  })
})
