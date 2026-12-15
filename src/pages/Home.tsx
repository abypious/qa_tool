import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { BookOpen, Building2, ChevronDown, CloudUpload, Copy, HardDrive, ExternalLink, FileSpreadsheet, Home as HomeIcon, MoreVertical, Plus, Search, Trash2 } from 'lucide-react'
import { go } from '../App.tsx'
import { cx, Dialog, Button, IconButton, Toast } from '../components/ui.tsx'
import { NewQaDialog } from './NewQaDialog.tsx'
import { LibraryView } from './LibraryView.tsx'
import { ClientsView } from './ClientsView.tsx'
import { deleteDoc, listDocs, listLocalDocs, moveLocalDocsToServer, saveDoc, storageInfo } from '../lib/store.ts'
import { driveConfigured } from '../lib/drive.ts'
import { progress, sheetFileName, uid, type QaDoc } from '../lib/types.ts'

export function Home({ view, initialClient }: { view: 'home' | 'library' | 'clients'; initialClient?: string }) {
  const [docs, setDocs] = useState<QaDoc[] | null>(null)
  const [error, setError] = useState<string>()
  const [creating, setCreating] = useState(false)
  const [q, setQ] = useState('')
  const [flow, setFlow] = useState('')
  const [client, setClient] = useState(initialClient ?? '')
  const [menu, setMenu] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<QaDoc | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const [storage, setStorage] = useState<string | null>(null)
  const [localCount, setLocalCount] = useState(0)
  const [moving, setMoving] = useState(false)

  const load = () => listDocs().then((d) => { setDocs(d); setError(undefined) }, (e: Error) => { setDocs([]); setError(e.message) })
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
  const shown = (docs ?? []).filter((d) => {
    const hay = `${sheetFileName(d)} ${d.client} ${d.ticketNo}`.toLowerCase()
    return (!q || hay.includes(q.toLowerCase())) && (!flow || d.flow === flow) && (!client || d.client === client)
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
        <nav className="space-y-0.5">
          <NavItem active={view === 'home'} icon={<HomeIcon size={18} />} onClick={() => go({ page: 'home' })}>Home</NavItem>
          <NavItem active={view === 'library'} icon={<BookOpen size={18} />} onClick={() => go({ page: 'library' })}>Step library</NavItem>
          <NavItem active={view === 'clients'} icon={<Building2 size={18} />} onClick={() => go({ page: 'clients' })}>Client list</NavItem>
        </nav>
        <div className="mt-auto space-y-2 px-4 py-3 text-xs text-faint">
          <div className="flex items-start gap-1.5" title={storage ?? ''}>
            <HardDrive size={14} className="mt-px shrink-0" />
            <span className="break-all">{storage ? `Stored on ${storage}` : 'Storage server not reachable'}</span>
          </div>
          {driveConfigured() ? 'Google Drive: ready (sign in when you save)' : 'Google Drive: not set up — see README. Download .xlsx works.'}
        </div>
      </aside>

      {/* Main surface */}
      <main className="my-3 mr-3 flex min-w-0 flex-1 flex-col rounded-3xl bg-surface">
        {view === 'library' ? (
          <LibraryView />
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
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-auto px-4 pt-4 pb-6">
              {error && <p className="m-4 rounded-lg bg-fail-soft p-3 text-fail">{error}</p>}
              {localCount > 0 && (
                <div className="m-4 flex items-center gap-3 rounded-2xl bg-primary-soft/50 p-4 text-sm">
                  <CloudUpload size={20} className="shrink-0 text-primary" />
                  <span className="flex-1">{localCount} QA sheet{localCount === 1 ? ' is' : 's are'} still saved only in this browser (from the first version).</span>
                  <Button variant="primary" disabled={moving} onClick={moveLocal}>{moving ? 'Moving…' : 'Move to server'}</Button>
                </div>
              )}
              {docs && !docs.length ? (
                <div className="mx-auto mt-16 max-w-md text-center">
                  <FileSpreadsheet size={56} className="mx-auto text-primary" strokeWidth={1.2} />
                  <h2 className="mt-4 text-lg">No QA sheets yet</h2>
                  <p className="mt-1 text-muted">Start with the ticket number, client and interface name. The steps and standard test cases are filled in for you.</p>
                  <Button variant="primary" className="mt-5" icon={<Plus size={18} />} onClick={() => setCreating(true)}>New QA sheet</Button>
                </div>
              ) : (
                <table className="w-full table-fixed text-left">
                  <thead>
                    <tr className="border-b border-line text-sm text-ink">
                      <th className="w-[42%] px-4 py-3 font-medium">Name</th>
                      <th className="px-3 py-3 font-medium">Client</th>
                      <th className="w-24 px-3 py-3 font-medium">Ticket</th>
                      <th className="w-28 px-3 py-3 font-medium">Flow</th>
                      <th className="w-44 px-3 py-3 font-medium">Progress</th>
                      <th className="w-44 px-3 py-3 font-medium">Modified</th>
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
                          <td className="px-3 text-muted">{d.ticketNo || '—'}</td>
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

      {creating && <NewQaDialog clients={clients} onClose={() => setCreating(false)} />}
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
