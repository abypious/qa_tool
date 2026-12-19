import { Pager, usePaged } from '../components/Pager.tsx'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { ChevronDown, Download, Plus, Search, X } from 'lucide-react'
import { Button, cx, Dialog, Field, inputCls, SkeletonRows, SortTh, sortRows, useSort } from '../components/ui.tsx'
import { CLIENT_STATUSES, emptyClient, ENVIRONMENTS, loadClients, PRIORITIES, sameName, saveClients, type Client, type ClientList } from '../lib/clients.ts'
import { listDocs } from '../lib/store.ts'
import type { QaDoc } from '../lib/types.ts'

/** Client list, ported from the OIP Work Tracker "Client list" page. "Tasks" there = QA sheets here. */

type Group = 'mine' | 'other' | 'unlisted'
interface Row { name: string; c: Client | null; g: Group; mapped: string[]; qaOnly: string[]; sheets: number; last: string }

const PRIO_STYLE: Record<string, string> = { HIGH: 'bg-fail-soft text-fail', MED: 'bg-part-soft text-part', LOW: 'bg-pass-soft text-pass', 'N/A': 'bg-pill text-faint' }
const STATUS_STYLE: Record<string, string> = { Active: 'bg-pass-soft text-pass', New: 'bg-[#e8f0fe] text-[#1967d2]', Stopped: 'bg-pill text-faint' }
const uniq = (xs: string[]) => [...new Map(xs.filter((x) => x.trim()).map((x) => [x.trim().toLowerCase(), x.trim()])).values()]

export function ClientsView({ onOpenSheets }: { onOpenSheets: (client: string) => void }) {
  const [list, setList] = useState<ClientList | null>(null)
  const [docs, setDocs] = useState<QaDoc[]>([])
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [tab, setTab] = useState<'' | Group>('')
  const [status, setStatus] = useState('')
  const [priority, setPriority] = useState('')
  const [person, setPerson] = useState('')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<Client | 'new' | null>(null)

  useEffect(() => {
    loadClients().then(setList, (e: Error) => setError(e.message))
    listDocs().then(setDocs, () => setDocs([]))
  }, [])

  const save = async (next: ClientList) => {
    setBusy(true)
    setError(undefined)
    try {
      setList(await saveClients(next))
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }

  const rows = useMemo<Row[]>(() => {
    if (!list) return []
    const sheetsOf = (n: string) => docs.filter((d) => sameName(d.client, n)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const listed = list.clients.map((c): Row => {
      const s = sheetsOf(c.name)
      return {
        name: c.name, c,
        g: list.me && sameName(c.oipPoc, list.me) ? 'mine' : 'other', // as in Work Tracker: My clients = you are the OIP POC
        mapped: c.interfaces,
        qaOnly: uniq(s.map((d) => d.interfaceName)).filter((i) => !c.interfaces.some((m) => sameName(m, i))),
        sheets: s.length, last: s[0]?.updatedAt ?? '',
      }
    })
    const unlisted = uniq(docs.map((d) => d.client)).filter((n) => !list.clients.some((c) => sameName(c.name, n))).map((n): Row => {
      const s = sheetsOf(n)
      return { name: n, c: null, g: 'unlisted', mapped: [], qaOnly: uniq(s.map((d) => d.interfaceName)), sheets: s.length, last: s[0]?.updatedAt ?? '' }
    })
    return [...listed, ...unlisted]
  }, [list, docs])

  const people = useMemo(() => uniq((list?.clients ?? []).flatMap((c) => [c.oipPoc, c.oipSpoc])).sort((a, b) => a.localeCompare(b)), [list])
  const needle = q.trim().toLowerCase()
  // Mine first, then the rest, A–Z, until a column name is clicked.
  const [sort, onSort] = useSort('clients')
  const filtered = rows
    .filter((r) => (!tab || r.g === tab) && (!status || r.c?.status === status) && (!priority || r.c?.priority === priority)
      && (!person || (r.c && (sameName(r.c.oipPoc, person) || sameName(r.c.oipSpoc, person))))
      && (!needle || [r.name, r.c?.env, r.c?.oipPoc, r.c?.oipSpoc, r.c?.bizomPoc, r.c?.bizomSpoc, ...r.mapped, ...r.qaOnly].some((v) => (v ?? '').toLowerCase().includes(needle))))
    .sort((a, b) => ({ mine: 0, other: 1, unlisted: 2 })[a.g] - ({ mine: 0, other: 1, unlisted: 2 })[b.g] || a.name.localeCompare(b.name))
  const shown = sortRows(filtered, sort, (r, k) => {
    if (k === 'client') return r.name
    if (k === 'priority') { const i = PRIORITIES.indexOf(r.c?.priority ?? ''); return i < 0 ? null : i } // HIGH, MED, LOW, N/A
    if (k === 'status') return r.c?.status
    if (k === 'oip') return r.c?.oipPoc || r.c?.oipSpoc
    if (k === 'bizom') return r.c?.bizomPoc || r.c?.bizomSpoc
    if (k === 'interfaces') return r.mapped.length
    return r.sheets
  })
  const paged = usePaged('clients', shown, [tab, status, priority, person, needle, sort])

  const listed = rows.filter((r) => r.g !== 'unlisted')
  const mine = rows.filter((r) => r.g === 'mine')

  const updateClient = (name: string, fn: (c: Client) => Client) =>
    list && save({ ...list, clients: list.clients.map((c) => (sameName(c.name, name) ? fn(c) : c)) })

  const exportCsv = () => {
    const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const lines = [['Client', 'Group', 'Priority', 'Environment', 'OIP Tarento POC', 'OIP Tarento SPOC', 'Bizom POC', 'Bizom SPOC', 'Status', 'Interfaces', 'QA sheets']]
      .concat(rows.map((r) => [r.name, r.g === 'mine' ? 'My client' : r.g === 'other' ? 'Other client' : 'Not in list', r.c?.priority ?? '', r.c?.env ?? '', r.c?.oipPoc ?? '', r.c?.oipSpoc ?? '', r.c?.bizomPoc ?? '', r.c?.bizomSpoc ?? '', r.c?.status ?? '', [...r.mapped, ...r.qaOnly].join('; '), String(r.sheets)]))
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob(['﻿' + lines.map((l) => l.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }))
    a.download = 'oip-client-list.csv'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  if (!list) {
    return (
      <div className="min-h-0 flex-1 overflow-auto px-8 py-6">
        <h1 className="text-[26px]">Client list</h1>
        {error ? <p className="mt-4 rounded-lg bg-fail-soft p-3 text-fail">{error}</p> : <div className="mt-4 rounded-2xl border border-line"><SkeletonRows rows={8} /></div>}
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
    <div className="min-h-0 flex-1 overflow-auto px-8 py-6">
      <div className="flex items-end gap-4">
        <div>
          <h1 className="text-[26px]">Client list</h1>
          <p className="mt-1 text-muted">Clients, their contacts and interfaces. Stored on the team folder. “My clients” are the ones where you are the OIP POC.</p>
        </div>
        <div className="ml-auto flex gap-2">
          <Button variant="outline" icon={<Download size={16} />} onClick={exportCsv}>Export</Button>
          <Button variant="primary" icon={<Plus size={18} />} onClick={() => setEditing('new')}>Add client</Button>
        </div>
      </div>

      {/* KPIs */}
      <div className="mt-5 grid gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Kpi label="Clients in list" value={listed.length} sub={`${listed.filter((r) => r.c?.status === 'Active').length} active · ${listed.filter((r) => r.c?.status === 'Stopped').length} stopped`} />
        <div className="rounded-2xl border border-line p-4">
          <div className="text-xs font-medium text-muted">My clients</div>
          <div className="text-[26px] leading-9">{mine.length}</div>
          <label className="mt-0.5 flex items-center gap-1 text-xs text-faint">
            I am
            <select value={list.me} disabled={busy} onChange={(e) => save({ ...list, me: e.target.value })} className="min-w-0 flex-1 rounded border border-line bg-white px-1 py-0.5 text-xs text-ink">
              <option value="">— pick your name —</option>
              {people.map((p) => <option key={p}>{p}</option>)}
            </select>
          </label>
        </div>
        <Kpi label="Other clients" value={rows.filter((r) => r.g === 'other').length} sub="clients you help with" />
        <Kpi label="High priority" value={listed.filter((r) => r.c?.priority === 'HIGH').length} sub={`${mine.filter((r) => r.c?.priority === 'HIGH').length} of them are yours`} />
        <Kpi label="QA sheets" value={docs.length} sub={`for ${rows.filter((r) => r.sheets).length} clients`} />
      </div>

      {error && <p className="mt-4 rounded-lg bg-fail-soft p-3 text-sm text-fail">{error}</p>}

      {/* Filters */}
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <div className="flex overflow-hidden rounded-full border border-line">
          {([['', 'All'], ['mine', 'My clients'], ['other', 'Other clients'], ['unlisted', 'Not in list']] as const).map(([g, label]) => (
            <button key={g} onClick={() => setTab(g)} className={cx('h-8 border-l border-line px-3.5 text-sm first:border-l-0', tab === g ? 'bg-primary-soft font-medium text-[#001d35]' : 'text-muted hover:bg-hover')}>{label}</button>
          ))}
        </div>
        <Select label="Any status" value={status} options={uniq([...CLIENT_STATUSES, ...listed.map((r) => r.c?.status ?? '')])} onChange={setStatus} />
        <Select label="Any priority" value={priority} options={uniq([...PRIORITIES, ...listed.map((r) => r.c?.priority ?? '')])} onChange={setPriority} />
        <Select label="Any OIP POC / SPOC" value={person} options={people} onChange={setPerson} />
        <div className="flex h-9 min-w-64 flex-1 items-center gap-2 rounded-full bg-pill px-3">
          <Search size={16} className="text-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search clients, people, environments or interfaces" className="flex-1 bg-transparent text-sm outline-none" />
        </div>
      </div>

      {/* Table */}
      <table ref={paged.anchor} className="mt-4 w-full table-fixed text-left text-sm">
        <thead>
          <tr className="border-b border-line">
            <SortTh label="Client" k="client" sort={sort} onSort={onSort} className="px-3 py-2.5" />
            <SortTh label="Priority" k="priority" sort={sort} onSort={onSort} className="w-24 px-2 py-2.5" />
            <SortTh label="Status" k="status" sort={sort} onSort={onSort} className="w-24 px-2 py-2.5" />
            <SortTh label="OIP Tarento" k="oip" sort={sort} onSort={onSort} className="w-52 px-2 py-2.5" />
            <SortTh label="Bizom" k="bizom" sort={sort} onSort={onSort} className="w-52 px-2 py-2.5" />
            <SortTh label="Interfaces" k="interfaces" sort={sort} onSort={onSort} firstDir="desc" className="w-40 px-2 py-2.5" />
            <SortTh label="QA sheets" k="sheets" sort={sort} onSort={onSort} firstDir="desc" align="right" className="w-28 px-2 py-2.5 text-right" />
            <th className="w-20" />
          </tr>
        </thead>
        <tbody key={paged.pageKey}>
          {paged.rows.map((r) => {
            const isOpen = open.has(r.name.toLowerCase())
            const toggle = () => setOpen((s) => { const n = new Set(s); const k = r.name.toLowerCase(); if (n.has(k)) n.delete(k); else n.add(k); return n })
            return [
              <tr key={r.name} className="border-b border-line align-top hover:bg-hover">
                <td className="px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="font-medium break-words">{r.name}</span>
                    {r.g === 'unlisted' && <span className="rounded-md bg-pill px-1.5 py-0.5 text-[11px] text-faint">Not in list</span>}
                    {r.g === 'mine' && <span className="rounded-md bg-primary-soft px-1.5 py-0.5 text-[11px] text-[#001d35]">Mine</span>}
                  </div>
                  {r.c?.env && <div className="text-xs text-faint">{r.c.env}</div>}
                </td>
                <td className="px-2 py-2.5">{r.c?.priority ? <Badge cls={PRIO_STYLE[r.c.priority]}>{r.c.priority}</Badge> : <Dash />}</td>
                <td className="px-2 py-2.5">{r.c?.status ? <Badge cls={STATUS_STYLE[r.c.status]}>{r.c.status}</Badge> : <Dash />}</td>
                <td className="px-2 py-2.5"><People poc={r.c?.oipPoc} spoc={r.c?.oipSpoc} /></td>
                <td className="px-2 py-2.5"><People poc={r.c?.bizomPoc} spoc={r.c?.bizomSpoc} /></td>
                <td className="px-2 py-2.5">
                  <button onClick={toggle} className={cx('flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs', isOpen ? 'border-primary text-primary' : 'border-line text-muted hover:bg-white')}>
                    <b>{r.mapped.length}</b> interface{r.mapped.length === 1 ? '' : 's'}
                    <ChevronDown size={13} className={cx('transition-transform', isOpen && 'rotate-180')} />
                  </button>
                  {r.qaOnly.length > 0 && <div className="mt-0.5 text-xs text-faint">+{r.qaOnly.length} QA'd, not mapped</div>}
                </td>
                <td className="px-2 py-2.5 text-right">
                  {r.sheets ? <button className="text-primary hover:underline" onClick={() => onOpenSheets(r.name)}>{r.sheets}</button> : <span className="text-faint">0</span>}
                  {r.last && <div className="text-xs text-faint">{new Date(r.last).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</div>}
                </td>
                <td className="px-2 py-2 text-right">
                  {r.c
                    ? <Button className="h-8 px-3" onClick={() => setEditing(r.c)}>Edit</Button>
                    : <Button className="h-8 px-3" disabled={busy} onClick={() => save({ ...list, clients: [...list.clients, { ...emptyClient(r.name), interfaces: r.qaOnly }] })}>Add</Button>}
                </td>
              </tr>,
              isOpen && (
                <tr key={r.name + ':ifaces'} className="border-b border-line bg-canvas">
                  <td colSpan={8} className="px-4 py-3">
                    <div className="mb-2 text-xs text-muted"><b className="text-ink">Interfaces of {r.name}</b> · {r.mapped.length} mapped{r.qaOnly.length ? ` · ${r.qaOnly.length} have a QA sheet but are not mapped (dashed, + to map)` : ''}</div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {r.mapped.map((i) => (
                        <span key={i} className="flex items-center gap-1 rounded-full border border-line bg-white py-0.5 pr-1 pl-2.5 text-xs">
                          {i}
                          <button aria-label={`Unmap ${i}`} disabled={busy} onClick={() => updateClient(r.name, (c) => ({ ...c, interfaces: c.interfaces.filter((x) => x !== i) }))} className="grid h-5 w-5 place-items-center rounded-full text-faint hover:bg-hover hover:text-fail"><X size={12} /></button>
                        </span>
                      ))}
                      {r.qaOnly.map((i) => (
                        <span key={i} className="flex items-center gap-1 rounded-full border border-dashed border-faint py-0.5 pr-1 pl-2.5 text-xs text-muted">
                          {i}
                          {r.c && <button aria-label={`Map ${i}`} disabled={busy} onClick={() => updateClient(r.name, (c) => ({ ...c, interfaces: uniq([...c.interfaces, i]) }))} className="grid h-5 w-5 place-items-center rounded-full text-pass hover:bg-pass-soft"><Plus size={12} /></button>}
                        </span>
                      ))}
                      {r.c && <MapInput disabled={busy} onAdd={(i) => updateClient(r.name, (c) => ({ ...c, interfaces: uniq([...c.interfaces, i]) }))} />}
                      {!r.mapped.length && !r.qaOnly.length && !r.c && <span className="text-xs text-faint">No interfaces</span>}
                    </div>
                  </td>
                </tr>
              ),
            ]
          })}
        </tbody>
      </table>
      {!shown.length && <p className="p-8 text-center text-muted">No clients match.</p>}
      {shown.length < rows.length && <p className="mt-3 text-xs text-faint">{shown.length} of {rows.length} clients match the filters</p>}

      {editing && (
        <ClientDialog
          client={editing === 'new' ? null : editing}
          list={list}
          busy={busy}
          people={people}
          onClose={() => setEditing(null)}
          onSave={async (next) => { if (await save(next)) setEditing(null) }}
        />
      )}
    </div>
    <Pager {...paged.pager} noun="client" footer className="rounded-b-3xl px-8" />
    </div>
  )
}

function ClientDialog({ client, list, busy, people, onClose, onSave }: { client: Client | null; list: ClientList; busy: boolean; people: string[]; onClose: () => void; onSave: (l: ClientList) => void }) {
  const [c, setC] = useState<Client>(client ?? emptyClient())
  const [ifaces, setIfaces] = useState('')
  const [err, setErr] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const set = (k: keyof Client) => (e: { target: { value: string } }) => setC({ ...c, [k]: e.target.value })
  const bizomPeople = uniq(list.clients.flatMap((x) => [x.bizomPoc, x.bizomSpoc])).sort((a, b) => a.localeCompare(b))

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const name = c.name.trim()
    if (!name) return setErr('Client name is required.')
    if (!client) {
      const dup = list.clients.find((x) => sameName(x.name, name))
      if (dup) return setErr(`${dup.name} is already in the client list.`)
      onSave({ ...list, clients: [...list.clients, { ...c, name, interfaces: uniq(ifaces.split(',')) }] })
    } else {
      onSave({ ...list, clients: list.clients.map((x) => (sameName(x.name, client.name) ? { ...c, name: client.name } : x)) })
    }
  }

  return (
    <Dialog
      title={client ? `Edit ${client.name}` : 'Add client'}
      onClose={onClose}
      footer={<>
        {client && (
          <button
            type="button"
            disabled={busy}
            onClick={() => (confirmDelete ? onSave({ ...list, clients: list.clients.filter((x) => !sameName(x.name, client.name)) }) : setConfirmDelete(true))}
            className={cx('mr-auto h-9 rounded-full px-4 text-sm font-medium disabled:opacity-50', confirmDelete ? 'bg-fail text-white' : 'text-fail hover:bg-fail-soft')}
          >
            {confirmDelete ? 'Click again to remove' : 'Remove client'}
          </button>
        )}
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={busy} type="submit" form="client-form">{busy ? 'Saving…' : 'Save'}</Button>
      </>}
    >
      <form id="client-form" onSubmit={submit} className="space-y-3">
        <Field label="Client name" hint={client ? 'Names cannot be changed (QA sheets refer to them).' : undefined}>
          <input className={inputCls} value={c.name} onChange={set('name')} readOnly={!!client} autoFocus={!client} />
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Priority"><select className={inputCls} value={c.priority} onChange={set('priority')}>{uniq([...PRIORITIES, c.priority]).map((p) => <option key={p}>{p}</option>)}</select></Field>
          <Field label="Status"><select className={inputCls} value={c.status} onChange={set('status')}>{uniq([...CLIENT_STATUSES, c.status]).map((p) => <option key={p}>{p}</option>)}</select></Field>
          <Field label="Environment"><input className={inputCls} value={c.env} onChange={set('env')} list="dl-env" /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="OIP Tarento POC"><input className={inputCls} value={c.oipPoc} onChange={set('oipPoc')} list="dl-oip" /></Field>
          <Field label="OIP Tarento SPOC"><input className={inputCls} value={c.oipSpoc} onChange={set('oipSpoc')} list="dl-oip" /></Field>
          <Field label="Bizom POC"><input className={inputCls} value={c.bizomPoc} onChange={set('bizomPoc')} list="dl-bizom" /></Field>
          <Field label="Bizom SPOC"><input className={inputCls} value={c.bizomSpoc} onChange={set('bizomSpoc')} list="dl-bizom" /></Field>
        </div>
        {!client && <Field label="Interfaces (optional, comma separated)"><input className={inputCls} value={ifaces} onChange={(e) => setIfaces(e.target.value)} /></Field>}
        {err && <p className="text-sm text-fail">{err}</p>}
        <datalist id="dl-env">{uniq([...ENVIRONMENTS, ...list.clients.map((x) => x.env)]).map((v) => <option key={v} value={v} />)}</datalist>
        <datalist id="dl-oip">{people.map((v) => <option key={v} value={v} />)}</datalist>
        <datalist id="dl-bizom">{bizomPeople.map((v) => <option key={v} value={v} />)}</datalist>
      </form>
    </Dialog>
  )
}

function MapInput({ onAdd, disabled }: { onAdd: (i: string) => void; disabled: boolean }) {
  const [v, setV] = useState('')
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) { onAdd(v.trim()); setV('') } }}>
      <input value={v} disabled={disabled} onChange={(e) => setV(e.target.value)} placeholder="+ map interface" className="h-7 w-48 rounded-full border border-line bg-white px-3 text-xs focus:border-primary focus:outline-none" />
    </form>
  )
}

const Kpi = ({ label, value, sub }: { label: string; value: number; sub: string }) => (
  <div className="rounded-2xl border border-line p-4">
    <div className="text-xs font-medium text-muted">{label}</div>
    <div className="text-[26px] leading-9">{value}</div>
    <div className="truncate text-xs text-faint">{sub}</div>
  </div>
)
const Badge = ({ cls, children }: { cls?: string; children: string }) => <span className={cx('rounded-full px-2 py-0.5 text-xs font-medium', cls ?? 'bg-pill text-muted')}>{children}</span>
const Dash = () => <span className="text-faint">–</span>
const People = ({ poc, spoc }: { poc?: string; spoc?: string }) =>
  poc || spoc ? (
    <div className="text-xs leading-5">
      <div><span className="text-faint">POC</span> {poc || '–'}</div>
      {spoc && <div><span className="text-faint">SPOC</span> {spoc}</div>}
    </div>
  ) : <Dash />

function Select({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (v: string) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={cx('h-8 rounded-lg border px-2 text-sm', value ? 'border-transparent bg-primary-soft text-[#001d35]' : 'border-line text-muted')}>
      <option value="">{label}</option>
      {options.map((o) => <option key={o}>{o}</option>)}
    </select>
  )
}
