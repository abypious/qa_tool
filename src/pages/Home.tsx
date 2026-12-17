import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react'
import { BookOpen, Building2, LogOut, Users as UsersIcon, ChevronDown, CloudUpload, Copy, HardDrive, ExternalLink, FileSpreadsheet, Home as HomeIcon, MoreVertical, Plus, Search, Trash2, Upload } from 'lucide-react'
import { go } from '../App.tsx'
import { cx, Dialog, Button, IconButton, SkeletonRows, SortTh, sortRows, Toast, useSort } from '../components/ui.tsx'
import { NewQaDialog } from './NewQaDialog.tsx'
import { LibraryView } from './LibraryView.tsx'
import { ClientsView } from './ClientsView.tsx'
import { UsersView } from './UsersView.tsx'
import { signOut, useMe, useOwnerNames } from '../lib/auth.ts'
import { cachedDocs, deleteDoc, getDoc, listDocsFresh as listDocs, listLocalDocs, moveLocalDocsToServer, saveDoc, storageInfo } from '../lib/store.ts'
import { duplicateGroups, identical, keeperOf, maybeIdentical } from '../lib/dupes.ts'
import { ConflictDialog } from '../components/ConflictDialog.tsx'
import { driveConfigured } from '../lib/drive.ts'
// Loaded when used: it brings the Excel reader (ExcelJS), which the list does not need.
const ImportDialog = lazy(() => import('./ImportDialog.tsx').then((m) => ({ default: m.ImportDialog })))
import { ownerOf, progress, sheetFileName, ticketUrl, uid, type QaDoc } from '../lib/types.ts'

export function Home({ view, initialClient }: { view: 'home' | 'library' | 'clients' | 'users'; initialClient?: string }) {
  const me = useMe()!
  const ownerNames = useOwnerNames()
  // The list from last time shows at once; the fresh one replaces it when it arrives.
  const [docs, setDocs] = useState<QaDoc[] | null>(cachedDocs)
  const [refreshing, setRefreshing] = useState(true)
  const [error, setError] = useState<string>()
  const [creating, setCreating] = useState(false)
  const [importing, setImporting] = useState<{ file?: File } | null>(null)
  const [q, setQ] = useState('')
  const [flow, setFlow] = useState('')
  const [client, setClient] = useState(initialClient ?? '')
  const [owner, setOwner] = useState('')
  const [menu, setMenu] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<QaDoc | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const [storage, setStorage] = useState<string | null>(null)
  const [localCount, setLocalCount] = useState(0)
  const [moving, setMoving] = useState(false)

  const load = () => listDocs().then((d) => { setDocs(d); setError(undefined); void scanDupes(d) }, (e: Error) => { setDocs((x) => x ?? []); setError(e.message) }).finally(() => setRefreshing(false))

  // Same QA saved twice: identical copies are reduced to one; different ones wait for the user to resolve them.
  const [dupes, setDupes] = useState<{ a: QaDoc; b: QaDoc }[]>([])
  const [resolving, setResolving] = useState<{ a: QaDoc; b: QaDoc } | null>(null)
  const [resolveBusy, setResolveBusy] = useState(false)
  // Both copies with their screenshots (the list has only the text), loaded when Resolve is clicked.
  const [opening, setOpening] = useState('')
  const openResolve = async (a: QaDoc, b: QaDoc) => {
    setOpening(a.id + b.id)
    try {
      const [fa, fb] = await Promise.all([getDoc(a.id), getDoc(b.id)])
      if (!fa || !fb) { setToast('One of the copies is no longer there.'); setDupes((x) => x.filter((p) => p.b.id !== b.id)); return }
      setResolving({ a: fa, b: fb })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setOpening('')
    }
  }
  const DISMISSED = 'qa:duplicates-kept'
  const pairKey = (x: QaDoc, y: QaDoc) => [x.id, y.id].sort().join('+')
  const scanDupes = async (list: QaDoc[]) => {
    const groups = duplicateGroups(list)
    if (!groups.length) return setDupes([])
    const kept = new Set<string>(JSON.parse(localStorage.getItem(DISMISSED) ?? '[]') as string[])
    const pending: { a: QaDoc; b: QaDoc }[] = []
    let removed = 0
    for (const g of groups) {
      const keep = keeperOf(g)
      for (const d of g) {
        if (d.id === keep.id || kept.has(pairKey(keep, d))) continue
        // The list already has the text: copies that differ there are shown at once, without downloading
        // screenshots. Only copies that look the same have their screenshots compared.
        if (!maybeIdentical(keep, d)) { pending.push({ a: keep, b: d }); setDupes([...pending]); continue }
        const [fa, fd] = await Promise.all([getDoc(keep.id), getDoc(d.id)].map((p) => p.catch(() => undefined)))
        if (!fa || !fd) continue
        if (identical(fa, fd)) { await deleteDoc(d.id); removed++ }
        else { pending.push({ a: keep, b: d }); setDupes([...pending]) }
      }
    }
    setDupes(pending)
    if (removed) {
      setToast(`Found ${removed} identical duplicate${removed === 1 ? '' : 's'} — kept one copy of each.`)
      setDocs(await listDocs())
    }
  }
  useEffect(() => {
    load()
    storageInfo().then((s) => setStorage(s.storage), () => setStorage(null))
    listLocalDocs().then((d) => setLocalCount(d.length))
  }, [])
  const moveLocal = async () => {
    setMoving(true)
    try {
      const n = await moveLocalDocsToServer()
      setLocalCount(0)
      setToast(`Moved ${n} QA sheet${n === 1 ? '' : 's'} to the server.`)
      await load()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setMoving(false)
    }
  }
  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [menu])

  const clients = useMemo(() => [...new Set((docs ?? []).map((d) => d.client).filter(Boolean))].sort(), [docs])
  // Newest first until a column name is clicked.
  const [sort, onSort] = useSort('sheets', { key: 'modified', dir: 'desc' })
  const shown = sortRows((docs ?? []).filter((d) => {
    const hay = `${sheetFileName(d)} ${d.client} ${d.ticketNo} ${ownerOf(d)}`.toLowerCase()
    return (!q || hay.includes(q.toLowerCase())) && (!flow || d.flow === flow) && (!client || d.client === client) && (!owner || ownerOf(d) === owner)
  }), sort, (d, k) => {
    if (k === 'name') return sheetFileName(d)
    if (k === 'client') return d.client
    if (k === 'ticket') { const t = d.ticketNo.trim().replace(/^#/, ''); return /^\d+$/.test(t) ? Number(t) : t }
    if (k === 'owner') return ownerOf(d)
    if (k === 'flow') return d.flow
    if (k === 'progress') { const p = progress(d); const all = p.passed + p.partial + p.failed + p.open; return all ? (p.passed + p.partial + p.failed) / all : 0 }
    return d.updatedAt
  })

  const duplicate = async (d: QaDoc) => {
    const now = new Date().toISOString()
    const copy: QaDoc = { ...structuredClone(d), id: uid(), interfaceName: `${d.interfaceName}_copy`, drive: undefined, createdAt: now, updatedAt: now }
    await saveDoc(copy)
    await load()
    setToast(`Made a copy: ${sheetFileName(copy)}`)
  }

  return (
    <div className="flex h-full">
      {/* Side navigation */}
      <aside className="flex w-64 shrink-0 flex-col px-3 py-3">
        <div className="mb-4 flex items-center gap-2.5 px-3 py-2">
          <img src="/favicon.svg" alt="" className="h-9 w-9" />
          <span className="text-[22px] text-muted">QA Tool</span>
        </div>
        <button onClick={() => setCreating(true)} className="mb-4 ml-1 flex h-14 w-28 items-center gap-3 rounded-2xl bg-white px-5 text-sm font-medium shadow-[0_1px_3px_rgba(0,0,0,.3),0_4px_8px_3px_rgba(0,0,0,.15)] hover:bg-[#edf2fa]">
          <Plus size={24} /> New
        </button>
        <button onClick={() => setImporting({})} className="mb-4 ml-1 flex items-center gap-3 rounded-full px-5 py-2 text-sm text-ink hover:bg-hover" title="Upload an existing QA sheet (.xlsx) to reuse or edit it">
          <Upload size={18} /> Upload sheet
        </button>
        <nav className="space-y-0.5">
          <NavItem active={view === 'home'} icon={<HomeIcon size={18} />} onClick={() => go({ page: 'home' })}>Home</NavItem>
          <NavItem active={view === 'library'} icon={<BookOpen size={18} />} onClick={() => go({ page: 'library' })}>Step library</NavItem>
          <NavItem active={view === 'clients'} icon={<Building2 size={18} />} onClick={() => go({ page: 'clients' })}>Client list</NavItem>
          <NavItem active={view === 'users'} icon={<UsersIcon size={18} />} onClick={() => go({ page: 'users' })}>{me.role === 'admin' ? 'Users' : 'My activity'}</NavItem>
        </nav>
        <div className="mt-auto flex items-center gap-2.5 rounded-2xl px-3 py-2" title={me.email}>
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#e8f0fe] text-xs font-medium text-[#1967d2]">{me.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm">{me.name}</div>
            <div className="truncate text-xs text-faint">{me.email}</div>
          </div>
          <IconButton label="Sign out" onClick={() => void signOut()}><LogOut size={16} /></IconButton>
        </div>
        <div className="space-y-2 px-4 py-3 text-xs text-faint">
          <div className="flex items-start gap-1.5" title={storage ?? ''}>
            <HardDrive size={14} className="mt-px shrink-0" />
            <span className="break-all">{storage ? `Stored on ${storage}` : 'Storage server not reachable'}</span>
          </div>
          {driveConfigured() ? 'Google Sheets: ready (Share → Open in Google Sheets)' : 'Google Drive: not set up — see README. Download .xlsx works.'}
        </div>
      </aside>

      {/* Main surface */}
      <main className="my-3 mr-3 flex min-w-0 flex-1 flex-col rounded-3xl bg-surface">
        {view === 'library' ? (
          <LibraryView />
        ) : view === 'users' ? (
          <UsersView />
        ) : view === 'clients' ? (
          <ClientsView onOpenSheets={(c) => go({ page: 'home', client: c })} />
        ) : (
          <>
            <div className="px-6 pt-6 text-center">
              <h1 className="text-[26px] text-ink">Welcome to QA Tool</h1>
              <div className="mx-auto mt-5 flex h-12 max-w-3xl items-center gap-3 rounded-full bg-pill px-4 focus-within:bg-white focus-within:shadow-md">
                <Search size={20} className="text-muted" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by interface, client or ticket" className="h-full flex-1 bg-transparent text-base outline-none placeholder:text-muted" />
              </div>
              <div className="mt-4 flex justify-center gap-2">
                <FilterChip label="Flow" value={flow} options={['API to File', 'File to API', 'API to API', 'File to File']} onChange={setFlow} />
                <FilterChip label="Client" value={client} options={clients} onChange={setClient} />
                <FilterChip label="Owner" value={owner} options={[...new Set([...ownerNames, ...(docs ?? []).map(ownerOf)])]} onChange={setOwner} />
              </div>
            </div>

            <div
              className="min-h-0 flex-1 overflow-auto px-4 pt-4 pb-6"
              onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }}
              onDrop={(e) => { const f = e.dataTransfer.files[0]; if (f && /\.xlsx$/i.test(f.name)) { e.preventDefault(); setImporting({ file: f }) } }}
            >
              {/* The list from last time is showing: a thin moving line until the fresh one is in. */}
              {refreshing && docs && <div aria-label="Updating the list" className="mb-1 h-0.5 overflow-hidden rounded-full bg-primary-soft"><div className="h-full w-1/3 animate-[qa-slide_1.1s_ease-in-out_infinite] rounded-full bg-primary" /></div>}
              {error && <p className="m-4 rounded-lg bg-fail-soft p-3 text-fail">{error}</p>}
              {dupes.map(({ a, b }) => (
                <div key={a.id + b.id} className="m-4 flex items-center gap-3 rounded-2xl bg-part-soft/70 p-4 text-sm">
                  <Copy size={20} className="shrink-0 text-part" />
                  <span className="flex-1"><b>{sheetFileName(a)}</b> is saved twice, and the two copies are different.</span>
                  <Button variant="primary" disabled={opening === a.id + b.id} onClick={() => void openResolve(a, b)}>{opening === a.id + b.id ? 'Loading both copies…' : 'Resolve'}</Button>
                </div>
              ))}
              {localCount > 0 && (
                <div className="m-4 flex items-center gap-3 rounded-2xl bg-primary-soft/50 p-4 text-sm">
                  <CloudUpload size={20} className="shrink-0 text-primary" />
                  <span className="flex-1">{localCount} QA sheet{localCount === 1 ? ' is' : 's are'} still saved only in this browser (from the first version).</span>
                  <Button variant="primary" disabled={moving} onClick={moveLocal}>{moving ? 'Moving…' : 'Move to server'}</Button>
                </div>
              )}
              {!docs ? <SkeletonRows /> : docs && !docs.length ? (
                <div className="mx-auto mt-16 max-w-md text-center">
                  <FileSpreadsheet size={56} className="mx-auto text-primary" strokeWidth={1.2} />
                  <h2 className="mt-4 text-lg">No QA sheets yet</h2>
                  <p className="mt-1 text-muted">Start with the ticket number, client and interface name. The steps and standard test cases are filled in for you.</p>
                  <div className="mt-5 flex justify-center gap-2">
                    <Button variant="primary" icon={<Plus size={18} />} onClick={() => setCreating(true)}>New QA sheet</Button>
                    <Button icon={<Upload size={18} />} onClick={() => setImporting({})}>Upload a sheet</Button>
                  </div>
                </div>
              ) : (
                <table className="w-full min-w-[960px] table-fixed text-left">
                  <thead>
                    <tr className="border-b border-line text-sm text-ink">
                      <SortTh label="Name" k="name" sort={sort} onSort={onSort} className="px-4 py-3" />
                      <SortTh label="Client" k="client" sort={sort} onSort={onSort} className="w-[15%] px-3 py-3" />
                      <SortTh label="Ticket" k="ticket" sort={sort} onSort={onSort} className="w-24 px-3 py-3" />
                      <SortTh label="Owner" k="owner" sort={sort} onSort={onSort} className="w-32 px-3 py-3" />
                      <SortTh label="Flow" k="flow" sort={sort} onSort={onSort} className="w-28 px-3 py-3" />
                      <SortTh label="Progress" k="progress" sort={sort} onSort={onSort} firstDir="desc" className="w-36 px-3 py-3" />
                      <SortTh label="Modified" k="modified" sort={sort} onSort={onSort} firstDir="desc" className="w-36 px-3 py-3" />
                      <th className="w-12" />
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((d) => {
                      const p = progress(d)
                      return (
                        <tr key={d.id} onClick={() => go({ page: 'qa', id: d.id })} className="cursor-pointer border-b border-line text-sm hover:bg-hover">
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-3">
                              <FileSpreadsheet size={20} className="shrink-0 text-[#188038]" />
                              <span className="truncate">{sheetFileName(d)}</span>
                            </div>
                          </td>
                          <td className="truncate px-3 text-muted">{d.client || '—'}</td>
                          <td className="px-3 text-muted">
                            {ticketUrl(d.ticketNo) ? (
                              <a href={ticketUrl(d.ticketNo)!} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="text-primary hover:underline" title="Open the ticket in Redmine">#{d.ticketNo.trim().replace(/^#/, '')}</a>
                            ) : d.ticketNo || '—'}
                          </td>
                          <td className="truncate px-3 text-muted">{ownerOf(d)}</td>
                          <td className="px-3 text-muted">{d.flow}</td>
                          <td className="px-3"><ProgressBar {...p} /></td>
                          <td className="px-3 whitespace-nowrap text-muted">{new Date(d.updatedAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                          <td className="relative pr-2" onClick={(e) => e.stopPropagation()}>
                            <IconButton label="More actions" onClick={(e) => { e.stopPropagation(); setMenu(menu === d.id ? null : d.id) }}><MoreVertical size={18} /></IconButton>
                            {menu === d.id && (
                              <div className="absolute top-10 right-2 z-20 w-52 rounded-lg bg-white py-2 shadow-[0_2px_6px_2px_rgba(0,0,0,.15)]">
                                {d.drive && <MenuItem icon={<ExternalLink size={16} />} onClick={() => window.open(d.drive!.link, '_blank')}>Open in Google Sheets</MenuItem>}
                                <MenuItem icon={<Copy size={16} />} onClick={() => duplicate(d)}>Make a copy</MenuItem>
                                <MenuItem icon={<Trash2 size={16} />} onClick={() => setConfirmDelete(d)}>Delete</MenuItem>
                              </div>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
              {docs && docs.length > 0 && !shown.length && <p className="p-8 text-center text-muted">Nothing matches your search.</p>}
            </div>
          </>
        )}
      </main>

      {creating && <NewQaDialog clients={clients} existing={docs ?? []} onClose={() => setCreating(false)} />}
      {importing && <Suspense fallback={null}><ImportDialog initialFile={importing.file} onClose={() => setImporting(null)} /></Suspense>}
      {resolving && (
        <ConflictDialog
          title="Two versions of the same QA sheet"
          a={resolving.a}
          b={resolving.b}
          aLabel={resolving.a.createdAt <= resolving.b.createdAt ? 'First copy' : 'Kept copy'}
          bLabel={resolving.a.createdAt <= resolving.b.createdAt ? 'Second copy' : 'Other copy'}
          busy={resolveBusy}
          onCancel={() => setResolving(null)}
          onResolve={async (r) => {
            const { a, b } = resolving
            setResolveBusy(true)
            try {
              if (r.kind === 'merge') {
                await saveDoc(r.doc)
                await deleteDoc(b.id)
                setToast(`Merged into one sheet: ${sheetFileName(r.doc)}`)
              } else {
                const kept = new Set<string>(JSON.parse(localStorage.getItem(DISMISSED) ?? '[]') as string[])
                kept.add(pairKey(a, b))
                localStorage.setItem(DISMISSED, JSON.stringify([...kept]))
                setToast('Kept both sheets.')
              }
              setDupes((x) => x.filter((p) => p.b.id !== b.id))
              setResolving(null)
              setDocs(await listDocs())
            } catch (e) {
              setError((e as Error).message)
            } finally {
              setResolveBusy(false)
            }
          }}
        />
      )}
      {confirmDelete && (
        <Dialog
          title="Delete QA sheet?"
          onClose={() => setConfirmDelete(null)}
          footer={<>
            <Button onClick={() => setConfirmDelete(null)}>Cancel</Button>
            <Button variant="primary" onClick={async () => { await deleteDoc(confirmDelete.id); setConfirmDelete(null); await load() }}>Delete</Button>
          </>}
        >
          <p className="text-muted"><b className="text-ink">{sheetFileName(confirmDelete)}</b> and its screenshots will be deleted from the storage server.{confirmDelete.drive && ' The copy in Google Drive is not touched.'}</p>
        </Dialog>
      )}
      {toast && <Toast onClose={() => setToast(null)}>{toast}</Toast>}
    </div>
  )
}

function NavItem({ active, icon, children, onClick }: { active: boolean; icon: ReactNode; children: ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} className={cx('flex h-9 w-full items-center gap-4 rounded-full px-4 text-sm', active ? 'bg-primary-soft font-medium text-[#001d35]' : 'text-ink hover:bg-[#e5e9ef]')}>
      {icon}
      {children}
    </button>
  )
}

function MenuItem({ icon, children, onClick }: { icon: ReactNode; children: ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex w-full items-center gap-3 px-4 py-2 text-sm hover:bg-hover">
      <span className="text-muted">{icon}</span>
      {children}
    </button>
  )
}

function FilterChip({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (v: string) => void }) {
  return (
    <label className={cx('relative inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium', value ? 'border-transparent bg-primary-soft text-[#001d35]' : 'border-line text-muted hover:bg-hover')}>
      {value || label}
      <ChevronDown size={16} />
      <select value={value} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label={label}>
        <option value="">Any {label.toLowerCase()}</option>
        {options.map((o) => <option key={o}>{o}</option>)}
      </select>
    </label>
  )
}

function ProgressBar({ total, passed, partial, failed }: { total: number; passed: number; partial: number; failed: number }) {
  if (!total) return <span className="text-faint">—</span>
  const pct = (n: number) => `${(n / total) * 100}%`
  return (
    <div className="flex items-center gap-2">
      <div className="flex h-1.5 flex-1 overflow-hidden rounded-full bg-pill">
        <div className="bg-pass" style={{ width: pct(passed) }} />
        <div className="bg-[#f9ab00]" style={{ width: pct(partial) }} />
        <div className="bg-fail" style={{ width: pct(failed) }} />
      </div>
      <span className="w-12 text-right text-xs text-muted">{passed + partial + failed}/{total}</span>
    </div>
  )
}
