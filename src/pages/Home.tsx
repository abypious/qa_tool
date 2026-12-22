import { Pager, usePaged } from '../components/Pager.tsx'
import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react'
import { BookOpen, Loader2, Building2, MessageSquare, ShieldAlert, Users as UsersIcon, ChevronDown, CloudUpload, Copy, ExternalLink, FileSpreadsheet, Home as HomeIcon, MoreVertical, Plus, Search, Trash2, Upload } from 'lucide-react'
import { go } from '../App.tsx'
import { cx, ConfirmDialog, Dialog, Button, IconButton, ProfileMenu, SkeletonRows, SortTh, sortRows, Toast, useSort, WaitPanel, type Wait } from '../components/ui.tsx'
import { listAccessRequests, useMe, useOwnerNames } from '../lib/auth.ts'
import { cachedDocs, copyDoc, deleteDoc, isCancelled, type CopyProgress, listDocsFresh as listDocs, listLocalDocs, moveLocalDocsToServer } from '../lib/store.ts'
import { findIssues } from '../lib/issues.ts'
import { ignoredIssues, scanDuplicates } from '../lib/resolver.ts'
import { loadClients, type Client } from '../lib/clients.ts'
import { listComments } from '../lib/comments.ts'
// Loaded when used: it brings the Excel reader (ExcelJS), which the list does not need.
// Pages and dialogs other than the sheet list load when first opened, so the home screen comes up sooner.
const NewQaDialog = lazy(() => import('./NewQaDialog.tsx').then((m) => ({ default: m.NewQaDialog })))
const LibraryView = lazy(() => import('./LibraryView.tsx').then((m) => ({ default: m.LibraryView })))
const ClientsView = lazy(() => import('./ClientsView.tsx').then((m) => ({ default: m.ClientsView })))
const UsersView = lazy(() => import('./UsersView.tsx').then((m) => ({ default: m.UsersView })))
const ProfileView = lazy(() => import('./ProfileView.tsx').then((m) => ({ default: m.ProfileView })))
const ResolverView = lazy(() => import('./ResolverView.tsx').then((m) => ({ default: m.ResolverView })))
const ImportDialog = lazy(() => import('./ImportDialog.tsx').then((m) => ({ default: m.ImportDialog })))
import { ownerOf, progress, sheetFileName, ticketUrl, uid, type QaDoc } from '../lib/types.ts'

export function Home({ view, initialClient }: { view: 'home' | 'library' | 'clients' | 'users' | 'resolve' | 'profile'; initialClient?: string }) {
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

  const [localCount, setLocalCount] = useState(0)
  const [moving, setMoving] = useState(false)

  // Once the list is up and the browser is idle, fetch the editor and the new-sheet dialog, so opening them is instant.
  useEffect(() => {
    const warm = () => { void import('./Builder.tsx'); void import('./NewQaDialog.tsx') }
    const idle = window.requestIdleCallback ? window.requestIdleCallback(warm, { timeout: 4000 }) : window.setTimeout(warm, 2000)
    return () => (window.cancelIdleCallback ? window.cancelIdleCallback(idle) : window.clearTimeout(idle))
  }, [])

  const load = () => listDocs().then((d) => { setDocs(d); setError(undefined); if (view !== 'resolve') void scanDupes(d) }, (e: Error) => { setDocs((x) => x ?? []); setError(e.message) }).finally(() => setRefreshing(false))

  // Things to resolve (duplicate sheets, client names, repeated IDs): counted here, fixed on the Resolver page.
  const [pairs, setPairs] = useState(0)
  const [openComments, setOpenComments] = useState(0)
  useEffect(() => { listComments().then((l) => setOpenComments(l.filter((c) => !c.resolved).length), () => undefined) }, [view])
  // Admins: open access requests, counted on the Users item (and recounted when one is approved or declined).
  const [accessAsks, setAccessAsks] = useState(0)
  useEffect(() => {
    if (me.role !== 'admin') return
    const count = () => listAccessRequests().then((l) => setAccessAsks(l.length), () => undefined)
    void count()
    window.addEventListener('qa:access-requests', count)
    return () => window.removeEventListener('qa:access-requests', count)
  }, [view, me.role])
  const [clientList, setClientList] = useState<Client[] | null>(null)
  const [ignoreTick, setIgnoreTick] = useState(0)
  const scanDupes = async (list: QaDoc[]) => {
    const { removed } = await scanDuplicates(list, (p) => setPairs(p.length))
    if (removed) {
      setToast(`Found ${removed} identical duplicate${removed === 1 ? '' : 's'} — kept one copy of each.`)
      setDocs(await listDocs())
    }
  }
  const toResolve = useMemo(
    () => pairs + (docs && clientList ? findIssues(docs, clientList, ignoredIssues()).length : 0),
    [pairs, docs, clientList, ignoreTick], // eslint-disable-line react-hooks/exhaustive-deps
  )
  useEffect(() => { loadClients().then((l) => setClientList(l.clients), () => setClientList([])) }, [view])
  useEffect(() => {
    load()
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
  const paged = usePaged('sheets', shown, [q, flow, client, owner, sort])

  // Making a copy: shown in a window with its stages; it can go on in the background or be cancelled.
  const [copying, setCopying] = useState<{ name: string; progress: CopyProgress; images: number; hidden: boolean; stop: AbortController } | null>(null)
  const duplicate = async (d: QaDoc) => {
    setMenu(null)
    if (copying) { setCopying((c) => c && { ...c, hidden: false }); return }
    const stop = new AbortController()
    const name = sheetFileName(d)
    setCopying({ name, progress: { stage: 0, done: 0, total: 0 }, images: d.evidence.length, hidden: false, stop })
    try {
      const now = new Date().toISOString()
      const { doc: copy, missing } = await copyDoc(
        d.id,
        (x) => ({ ...x, id: uid(), interfaceName: `${x.interfaceName}_copy`, drive: undefined, createdAt: now, updatedAt: now }),
        { signal: stop.signal, onProgress: (progress) => setCopying((c) => (c && c.stop === stop ? { ...c, progress } : c)) },
      )
      await load()
      setToast(`Made a copy: ${sheetFileName(copy)}${missing ? ` — ${missing} screenshot${missing === 1 ? '' : 's'} could not be read from the original and ${missing === 1 ? 'was' : 'were'} left out` : ''}`)
    } catch (e) {
      if (isCancelled(e)) setToast(`Copy of ${name} cancelled — nothing was saved.`)
      else setError(`Could not make a copy of ${name}: ${(e as Error).message}`)
    } finally {
      setCopying((c) => (c?.stop === stop ? null : c))
    }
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
          {/* Users and their activity: admins only. */}
          {me.role === 'admin' && (
            <NavItem active={view === 'users'} icon={<UsersIcon size={18} />} onClick={() => go({ page: 'users' })}>
              Users
              {accessAsks > 0 && <span className="ml-auto rounded-full bg-part px-2 text-xs leading-5 font-medium text-white" title={`${accessAsks} access request${accessAsks === 1 ? '' : 's'}`}>{accessAsks}</span>}
            </NavItem>
          )}
          <NavItem active={view === 'resolve'} icon={<ShieldAlert size={18} />} onClick={() => go({ page: 'resolve' })}>
            Resolver
            {toResolve + openComments > 0 && <span className="ml-auto rounded-full bg-part px-2 text-xs leading-5 font-medium text-white">{toResolve + openComments}</span>}
          </NavItem>
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
      {/* Top bar: the signed-in person, top right */}
      <header className="flex h-16 shrink-0 items-center justify-end px-4">
        <ProfileMenu />
      </header>
      {/* Main surface */}
      <main className="mr-3 mb-3 flex min-h-0 min-w-0 flex-1 flex-col rounded-3xl bg-surface">
        {/* Each page fades in when you move to it. */}
        <div key={view} className="qa-page flex min-h-0 min-w-0 flex-1 flex-col">
        {view !== 'home' ? (
          <Suspense fallback={<div className="px-8 py-6"><SkeletonRows /></div>}>
            {view === 'library' ? <LibraryView />
              : view === 'profile' ? <ProfileView />
              : view === 'users' ? <UsersView />
              : view === 'resolve' ? <ResolverView onChanged={() => { setIgnoreTick((n) => n + 1); void listDocs().then(setDocs, () => undefined); loadClients({ fresh: true }).then((l) => setClientList(l.clients), () => undefined) }} onPairs={setPairs} onOpenComments={setOpenComments} />
              : <ClientsView onOpenSheets={(c) => go({ page: 'home', client: c })} />}
          </Suspense>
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
              {openComments > 0 && (
                <div className="m-4 flex items-center gap-3 rounded-2xl bg-primary-soft/50 p-4 text-sm">
                  <MessageSquare size={20} className="shrink-0 text-primary" />
                  <span className="flex-1">{openComments} open review comment{openComments === 1 ? '' : 's'} on sheets.</span>
                  <Button variant="primary" onClick={() => { location.hash = '#/resolve?tab=comments' }}>Read comments</Button>
                </div>
              )}
              {toResolve > 0 && (
                <div className="m-4 flex items-center gap-3 rounded-2xl bg-part-soft/70 p-4 text-sm">
                  <ShieldAlert size={20} className="shrink-0 text-part" />
                  <span className="flex-1">{toResolve} thing{toResolve === 1 ? ' needs' : 's need'} a look: duplicate sheets, client names or test case IDs.</span>
                  <Button variant="primary" onClick={() => go({ page: 'resolve' })}>Open Resolver</Button>
                </div>
              )}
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
                <>
                <table ref={paged.anchor} className="w-full min-w-[960px] table-fixed text-left">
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
                  <tbody key={paged.pageKey}>
                    {paged.rows.map((d) => {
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
                              <div className="qa-menu absolute top-10 right-2 z-20 w-52 rounded-lg bg-white py-2 shadow-[0_2px_6px_2px_rgba(0,0,0,.15)]">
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
                </>
              )}
              {docs && docs.length > 0 && !shown.length && <p className="p-8 text-center text-muted">Nothing matches your search.</p>}
            </div>
            {/* Fixed at the bottom of the page, outside the scrolling list. */}
            {docs && docs.length > 0 && <Pager {...paged.pager} noun="sheet" footer className="rounded-b-3xl px-6" />}
          </>
        )}
        </div>
      </main>
      </div>

      {creating && <Suspense fallback={null}><NewQaDialog clients={clients} existing={docs ?? []} onClose={() => setCreating(false)} /></Suspense>}
      {importing && <Suspense fallback={null}><ImportDialog initialFile={importing.file} onClose={() => setImporting(null)} /></Suspense>}
      {confirmDelete && (
        <ConfirmDialog
          onClose={() => setConfirmDelete(null)}
          ask={{
            title: 'Delete QA sheet?',
            body: <><b className="text-ink">{sheetFileName(confirmDelete)}</b> and its screenshots will be deleted from the storage server.{confirmDelete.drive && ' The copy in Google Drive is not touched.'}</>,
            confirm: 'Delete', busyLabel: 'Deleting…',
            run: async () => { await deleteDoc(confirmDelete.id); setToast(`Deleted ${sheetFileName(confirmDelete)}`); await load() },
          }}
        />
      )}
      {copying && !copying.hidden && (
        <Dialog
          title="Making a copy"
          onClose={() => setCopying((c) => c && { ...c, hidden: true })}
          footer={
            <>
              <Button onClick={() => { copying.stop.abort(); setCopying((c) => c && { ...c }) }} disabled={copying.stop.signal.aborted}>{copying.stop.signal.aborted ? 'Cancelling…' : 'Cancel copy'}</Button>
              <Button variant="primary" onClick={() => setCopying((c) => c && { ...c, hidden: true })}>Continue in background</Button>
            </>
          }
        >
          <WaitPanel wait={copyWait(copying.name, copying.images, copying.progress)} />
        </Dialog>
      )}
      {copying?.hidden && (
        <button
          onClick={() => setCopying((c) => c && { ...c, hidden: false })}
          className="fixed right-6 bottom-6 z-[60] flex items-center gap-2 rounded-full bg-white px-4 py-2.5 text-sm shadow-[0_1px_3px_rgba(0,0,0,.3),0_4px_8px_3px_rgba(0,0,0,.15)] hover:bg-hover"
          title="Show the copy's progress"
        >
          <Loader2 size={16} className="animate-spin text-primary" />
          Making a copy{copying.progress.stage > 0 && copying.progress.total ? ` · ${copying.progress.stage === 1 ? 'reading' : 'saving'} screenshot ${copying.progress.done} of ${copying.progress.total}` : '…'}
        </button>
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

/** The stages of making a copy, with how far the screenshots are. */
function copyWait(name: string, images: number, p: CopyProgress): Wait {
  const shots = (verb: string) => (p.total ? `${verb} ${p.done} of ${p.total}` : undefined)
  return {
    title: `Copying ${name}`,
    at: p.stage === 2 && p.done === p.total && p.total > 0 ? 3 : p.stage === 2 && !images ? 3 : p.stage,
    stages: [
      { label: 'Read the sheet' },
      { label: images ? `Read its ${images} screenshot${images === 1 ? '' : 's'}` : 'No screenshots to read', detail: shots('Read') },
      { label: images ? 'Save the screenshots into the copy' : 'No screenshots to save', detail: shots('Saved') },
      { label: 'Save the copy' },
    ],
    hints: [
      [10, 'Every screenshot is read from the original and saved again into the copy, so sheets with many screenshots take a while.'],
      [30, 'Still working. You can choose “Continue in background” and keep using the tool; a message shows when the copy is ready.'],
      [60, 'A screenshot that does not come within 45 seconds is skipped (the message at the end says how many); one that cannot be saved is tried again once.'],
    ],
  }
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
