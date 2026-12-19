import { Pager, usePaged } from '../components/Pager.tsx'
import { useEffect, useMemo, useState } from 'react'
import { Check, MessageSquare, AlertCircle, UserPlus, FilePlus2, FileSpreadsheet, FileX2, LogIn, Pencil, Plus, Search, Settings2, Trash2, UserCog, X } from 'lucide-react'
import { go } from '../App.tsx'
import { Avatar } from '../components/Avatar.tsx'
import { declineAccessRequest, listAccessRequests, listUsers, removeUser, saveUser, useMe, userActivity, type AccessRequest, type Activity, type Role, type UserRow } from '../lib/auth.ts'
import { ENVIRONMENTS, loadClients } from '../lib/clients.ts'
import { Button, ConfirmDialog, cx, Dialog, Field, IconButton, inputCls, Toast, Skeleton, SkeletonRows, SortTh, sortRows, useSort } from '../components/ui.tsx'

/** People who may sign in, and what each of them did. Admins manage the list; everyone sees their own activity. */
export function UsersView() {
  const me = useMe()!
  const admin = me.role === 'admin'
  const [rows, setRows] = useState<UserRow[] | null>(null)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [selected, setSelected] = useState(me.email)
  const [editing, setEditing] = useState<UserRow | 'new' | { request: AccessRequest } | null>(null)
  /** People who signed in with Google but are not on the list yet, asking for access. */
  const [requests, setRequests] = useState<AccessRequest[]>([])
  const [declining, setDeclining] = useState<AccessRequest | null>(null)
  const [removing, setRemoving] = useState<UserRow | null>(null)
  const [toast, setToast] = useState('')
  const [tick, setTick] = useState(0)

  const load = () => {
    if (!admin) return
    listUsers().then((l) => { setRows(l.users); setError(''); setTick((t) => t + 1) }, (e: Error) => setError(e.message))
    listAccessRequests().then(setRequests, () => undefined)
  }
  useEffect(load, [admin])

  const [sort, onSort] = useSort('users', { key: 'name', dir: 'asc' })
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return sortRows((rows ?? []).filter((u) => !s || `${u.name} ${u.email}`.toLowerCase().includes(s)), sort, (u, k) =>
      k === 'role' ? u.role : k === 'login' ? u.lastLogin : k === 'activity' ? u.lastActivity?.at : u.name)
  }, [rows, q, sort])
  const paged = usePaged('users', shown, [q, sort])
  const person = rows?.find((u) => u.email === selected)

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col overflow-auto px-8 py-6">
        <div className="flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="text-[26px]">Users</h1>
            <p className="mt-1 max-w-3xl text-muted">
              {admin
                ? 'Only the people listed here can sign in, with the Google account of that email. Their names are the owner list on sheets and library steps.'
                : 'Only an admin can add or remove people. Below is what you did in the QA Tool.'}
            </p>
          </div>
          {admin && <Button variant="primary" icon={<Plus size={18} />} onClick={() => setEditing('new')}>Add person</Button>}
        </div>

        {error && <div className="mt-4 flex items-center gap-2 rounded-xl bg-fail-soft px-4 py-2.5 text-sm text-fail"><AlertCircle size={16} /> {error}</div>}

        {admin && requests.length > 0 && (
          <section className="mt-4 rounded-2xl border border-[#f9dfa1] bg-part-soft/50 p-4" aria-label="Access requests">
            <h2 className="flex items-center gap-2 text-sm font-medium"><UserPlus size={16} className="text-part" /> Access requests <span className="rounded-full bg-part px-2 text-xs text-white">{requests.length}</span></h2>
            <ul className="mt-2 divide-y divide-line/70">
              {requests.map((r) => (
                <li key={r.email} className="flex flex-wrap items-start gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm"><b>{r.name}</b> <span className="text-muted">{r.email}</span> <span className="text-xs text-faint">· {new Date(r.at).toLocaleString()}</span></div>
                    <p className="mt-0.5 whitespace-pre-wrap text-sm text-muted">{r.reason}</p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button onClick={() => setDeclining(r)}>Decline</Button>
                    <Button variant="primary" icon={<Check size={16} />} onClick={() => setEditing({ request: r })}>Approve…</Button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {admin && (
          <>
            <div className="mt-4 flex h-10 w-80 items-center gap-2 rounded-full bg-pill px-4">
              <Search size={16} className="text-muted" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people" className="flex-1 bg-transparent text-sm outline-none" />
              {q && <button onClick={() => setQ('')} aria-label="Clear search" className="text-muted"><X size={14} /></button>}
            </div>
            {!rows && !error && <div className="mt-4"><SkeletonRows rows={4} /></div>}
            {rows && (
              <>
              <table ref={paged.anchor} className="mt-4 w-full table-fixed text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs text-muted">
                    <SortTh label="Name" k="name" sort={sort} onSort={onSort} className="w-[30%] px-3 py-2" />
                    <SortTh label="Role" k="role" sort={sort} onSort={onSort} className="w-[12%] px-3 py-2" />
                    <SortTh label="Last sign-in" k="login" sort={sort} onSort={onSort} firstDir="desc" className="w-[16%] px-3 py-2" />
                    <SortTh label="Last activity" k="activity" sort={sort} onSort={onSort} firstDir="desc" className="px-3 py-2" />
                    <th className="w-24" />
                  </tr>
                </thead>
                <tbody key={paged.pageKey}>
                  {paged.rows.map((u) => (
                    <tr
                      key={u.email}
                      onClick={() => setSelected(u.email)}
                      className={cx('group cursor-pointer border-b border-line', selected === u.email ? 'bg-primary-soft/60' : 'hover:bg-hover')}
                    >
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-3">
                          <Avatar who={u} />
                          <div className="min-w-0">
                            <div className="truncate font-medium">{u.name}{u.email === me.email && <span className="ml-1.5 text-xs font-normal text-faint">(you)</span>}</div>
                            <div className="truncate text-xs text-muted">{u.email}</div>
                          </div>
                        </div>
                      </td>
                      <td className="truncate px-3"><RolePill role={u.role} clients={u.clients} envs={u.envs} /></td>
                      <td className="px-3 text-muted">{u.lastLogin ? ago(u.lastLogin) : <span className="text-faint">never</span>}</td>
                      <td className="truncate px-3 text-muted">{u.lastActivity ? <>{describe(u.lastActivity)} · <span className="text-faint">{ago(u.lastActivity.at)}</span></> : <span className="text-faint">—</span>}</td>
                      <td className="px-2 text-right">
                        <span className="inline-flex opacity-0 group-hover:opacity-100 focus-within:opacity-100" onClick={(e) => e.stopPropagation()}>
                          <IconButton label={`Edit ${u.name}`} onClick={() => setEditing(u)}><Pencil size={16} /></IconButton>
                          {u.email !== me.email && <IconButton label={`Remove ${u.name}`} onClick={() => setRemoving(u)}><Trash2 size={16} /></IconButton>}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </>
            )}
          </>
        )}
        {!admin && <ActivityList email={me.email} />}
      </div>
      {admin && rows && <Pager {...paged.pager} noun={['person', 'people']} footer className="rounded-bl-3xl px-8" />}
      </div>

      {admin && (
        <aside className="flex w-[26rem] shrink-0 flex-col border-l border-line">
          <div className="px-5 pt-6 pb-2">
            <div className="text-xs text-muted">Activity</div>
            <div className="truncate text-lg">{person?.name ?? selected}</div>
            <div className="truncate text-xs text-faint">{selected} · this month and last</div>
          </div>
          <div className="min-h-0 flex-1 overflow-auto px-5 pb-6"><ActivityList key={`${selected}:${tick}`} email={selected} /></div>
        </aside>
      )}

      {editing && (
        <PersonDialog
          person={editing === 'new' || 'request' in editing ? undefined : editing}
          request={editing !== 'new' && 'request' in editing ? editing.request : undefined}
          onClose={() => setEditing(null)}
          onSaved={(name, isNew) => { setEditing(null); setToast(isNew ? `${name} can now sign in` : `${name} saved`); load(); window.dispatchEvent(new Event('qa:access-requests')) }}
        />
      )}
      {declining && (
        <ConfirmDialog
          onClose={() => setDeclining(null)}
          ask={{
            title: `Decline ${declining.name}’s request?`,
            body: `${declining.email} stays without access. They can sign in with Google again to send a new request.`,
            confirm: 'Decline', busyLabel: 'Declining…',
            run: async () => { await declineAccessRequest(declining.email); setToast(`Declined ${declining.name}’s request`); load(); window.dispatchEvent(new Event('qa:access-requests')) },
          }}
        />
      )}
      {removing && (
        <RemoveDialog
          person={removing}
          onClose={() => setRemoving(null)}
          onRemoved={() => { setToast(`${removing.name} can no longer sign in`); setRemoving(null); if (selected === removing.email) setSelected(me.email); load() }}
        />
      )}
      {toast && <Toast onClose={() => setToast('')}>{toast}</Toast>}
    </div>
  )
}

/** A person's recent activity by day. `items`: already loaded (e.g. on the Profile page); otherwise fetched. */
export function ActivityList({ email, items: given }: { email: string; items?: Activity[] }) {
  const [items, setItems] = useState<Activity[] | null>(given ?? null)
  const [error, setError] = useState('')
  useEffect(() => { if (!given) userActivity(email).then(setItems, (e: Error) => setError(e.message)) }, [email, given])
  const paged = usePaged('activity', items ?? [], email, { sizes: [30], initialSize: 30 })
  if (error) return <p className="mt-4 text-sm text-fail">{error}</p>
  if (!items) return <div className="mt-4 space-y-3">{Array.from({ length: 5 }, (_, i) => <div key={i} className="flex items-center gap-3"><Skeleton className="h-8 w-8 rounded-full" /><Skeleton className="h-4 flex-1" style={{ maxWidth: `${70 - i * 8}%` }} /></div>)}</div>
  if (!items.length) return <p className="mt-4 text-sm text-faint">No activity yet.</p>
  let day = ''
  return (
    <>
    <ol ref={paged.anchor} key={paged.pageKey} className="mt-2">
      {paged.rows.map((a, i) => {
        const d = new Date(a.at).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
        const head = d !== day ? (day = d) : null
        const Icon = ICON[a.action] ?? Settings2
        const link = a.sheetId && a.action !== 'deleted sheet'
        return (
          <li key={i}>
            {head && <div className="mt-4 mb-1 text-xs font-medium text-faint">{head}</div>}
            <div className="flex items-start gap-3 py-1.5 text-sm">
              <Icon size={16} className="mt-0.5 shrink-0 text-muted" />
              <div className="min-w-0 flex-1">
                <span className="text-ink">{cap(a.action)}</span>
                {a.target && (link
                  ? <button className="ml-1 break-all text-left text-primary hover:underline" onClick={() => go({ page: 'qa', id: a.sheetId! })}>{a.target}</button>
                  : <span className="ml-1 break-all text-muted">{a.target}</span>)}
                {a.count && a.count > 1 && <span className="ml-1 text-xs text-faint">(edited {a.count}×)</span>}
              </div>
              <time className="shrink-0 text-xs text-faint" dateTime={a.at} title={new Date(a.at).toLocaleString()}>{new Date(a.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</time>
            </div>
          </li>
        )
      })}
    </ol>
    <Pager {...paged.pager} noun={['activity', 'activities']} compact className="mt-2" />
    </>
  )
}

const ICON: Record<string, typeof LogIn> = {
  'signed in': LogIn,
  'created sheet': FilePlus2,
  'edited sheet': FileSpreadsheet,
  'deleted sheet': FileX2,
  'exported sheet': FileSpreadsheet,
  'added user': UserCog,
  'updated user': UserCog,
  'removed user': UserCog,
  commented: MessageSquare,
  'replied to a comment': MessageSquare,
  'resolved a comment': MessageSquare,
  'reopened a comment': MessageSquare,
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const describe = (a: Activity) => `${cap(a.action)}${a.target ? ` ${a.target}` : ''}`

function ago(iso: string): string {
  const s = (Date.now() - Date.parse(iso)) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`
  return new Date(iso).toLocaleDateString()
}

function RolePill({ role, clients, envs }: { role: Role; clients?: string[]; envs?: string[] }) {
  const scope = [...(envs ?? []).map((e) => `all ${e}`), ...(clients ?? [])].join(', ')
  if (role === 'reviewer') return <span title={`Can read and comment on the sheets of: ${scope}`} className="inline-block max-w-full truncate rounded-full bg-[#e8f0fe] px-2 py-0.5 text-xs text-[#1967d2]">Reviewer · {scope}</span>
  return <span className={cx('rounded-full px-2 py-0.5 text-xs', role === 'admin' ? 'bg-part-soft text-part' : 'bg-pill text-muted')}>{role === 'admin' ? 'Admin' : 'Member'}</span>
}

function PersonDialog({ person, request, onClose, onSaved }: { person?: UserRow; request?: AccessRequest; onClose: () => void; onSaved: (name: string, isNew: boolean) => void }) {
  const me = useMe()!
  const [email, setEmail] = useState(person?.email ?? request?.email ?? '')
  const [name, setName] = useState(person?.name ?? request?.name ?? '')
  const [role, setRole] = useState<Role>(person?.role ?? 'member')
  const [clients, setClients] = useState<string[]>(person?.clients ?? [])
  const [envs, setEnvs] = useState<string[]>(person?.envs ?? [])
  const [known, setKnown] = useState<{ name: string; envs: string[] }[]>([])
  useEffect(() => {
    loadClients().then((l) => setKnown(l.clients.map((c) => ({ name: c.name, envs: c.env.split(',').map((e) => e.trim()).filter(Boolean) })).sort((a, b) => a.name.localeCompare(b.name))), () => undefined)
  }, [])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const self = person?.email === me.email

  async function save() {
    setBusy(true)
    setErr('')
    try {
      await saveUser({ email, name, role, clients: role === 'reviewer' ? clients : undefined, envs: role === 'reviewer' ? envs : undefined })
      onSaved(name.trim(), !person)
    } catch (e) {
      setErr((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={person ? `Edit ${person.name}` : request ? `Approve access for ${request.name}` : 'Add a person'}
      onClose={onClose}
      footer={
        <>
          {err && <span className="mr-auto text-sm text-fail">{err}</span>}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy || !email.trim() || !name.trim() || (role === 'reviewer' && !clients.length && !envs.length)} onClick={save}>{busy ? 'Saving…' : person ? 'Save' : request ? 'Approve' : 'Add'}</Button>
        </>
      }
    >
      <div className="space-y-3">
        {request && (
          <div className="rounded-xl bg-pill px-3 py-2 text-sm"><span className="text-xs text-muted">Their reason</span><p className="whitespace-pre-wrap">{request.reason}</p></div>
        )}
        <Field label="Google account email" hint={request ? 'Confirmed by their Google sign-in.' : 'They sign in with Google using exactly this address.'}>
          <input className={inputCls} type="email" value={email} disabled={!!person || !!request} onChange={(e) => setEmail(e.target.value)} placeholder="name@tarento.com" autoFocus={!person && !request} />
        </Field>
        <Field label="Name" hint="Shown as the owner of their sheets and library steps.">
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sandra" autoFocus={!!person} />
        </Field>
        <Field label="Role" hint={self ? 'You cannot remove your own admin role here; ask another admin.' : role === 'reviewer' ? 'Someone from the client: can read their client’s sheets, comment on them and download a report of each. No editing or anything else.' : 'Admins can add and remove people and see everyone’s activity.'}>
          <select className={inputCls} value={role} disabled={self} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="member">Member</option>
            <option value="admin">Admin</option>
            <option value="reviewer">Client reviewer</option>
          </select>
        </Field>
        {role === 'reviewer' && <ReviewerScope known={known} clients={clients} envs={envs} onClients={setClients} onEnvs={setEnvs} />}
      </div>
    </Dialog>
  )
}

/** Which sheets a reviewer sees: whole environments (New Prod, Old Prod…) and/or single clients. */
function ReviewerScope({ known, clients, envs, onClients, onEnvs }: {
  known: { name: string; envs: string[] }[]
  clients: string[]
  envs: string[]
  onClients: (c: string[]) => void
  onEnvs: (e: string[]) => void
}) {
  const [q, setQ] = useState('')
  const lower = (s: string) => s.toLowerCase()
  const allEnvs = [...new Set([...ENVIRONMENTS, ...known.flatMap((c) => c.envs)])]
  const count = (e: string) => known.filter((c) => c.envs.some((x) => lower(x) === lower(e))).length
  const byEnv = (c: { envs: string[] }) => c.envs.some((x) => envs.some((e) => lower(e) === lower(x)))
  const covered = new Set(known.filter(byEnv).map((c) => c.name))
  const total = new Set([...covered, ...clients]).size
  const shown = known.filter((c) => !q.trim() || lower(c.name).includes(lower(q.trim())))
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])
  return (
    <>
      <Field label="Environments" hint="Every client in a ticked environment, including clients added to it later.">
        <div className="flex flex-wrap gap-1.5">
          {allEnvs.map((e) => (
            <label key={e} className={cx('flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-sm', envs.includes(e) ? 'border-primary bg-primary-soft' : 'border-line hover:bg-hover')}>
              <input type="checkbox" className="accent-[#1a73e8]" checked={envs.includes(e)} onChange={() => onEnvs(toggle(envs, e))} />
              {e} <span className="text-xs text-muted">{count(e)}</span>
            </label>
          ))}
        </div>
      </Field>
      <Field label="Single clients" hint={`Can see the sheets of ${total} client${total === 1 ? '' : 's'}.`}>
        <div className="rounded-lg border border-line">
          <div className="flex items-center gap-2 border-b border-line px-3">
            <Search size={14} className="text-muted" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a client" className="h-9 flex-1 bg-transparent text-sm outline-none" />
            <button type="button" className="text-xs text-primary hover:underline" onClick={() => onClients([...new Set([...clients, ...shown.filter((c) => !covered.has(c.name)).map((c) => c.name)])])}>Tick all shown</button>
            {clients.length > 0 && <button type="button" className="text-xs text-muted hover:underline" onClick={() => onClients([])}>Clear</button>}
          </div>
          <div className="max-h-48 overflow-auto py-1">
            {shown.map((c) => {
              const viaEnv = covered.has(c.name)
              return (
                <label key={c.name} className={cx('flex items-center gap-2 px-3 py-1 text-sm', viaEnv ? 'text-muted' : 'cursor-pointer hover:bg-hover')}>
                  <input type="checkbox" className="accent-[#1a73e8]" disabled={viaEnv} checked={viaEnv || clients.includes(c.name)} onChange={() => onClients(toggle(clients, c.name))} />
                  <span className="flex-1 truncate">{c.name}</span>
                  <span className="text-xs text-faint">{viaEnv ? 'via environment' : c.envs.join(', ')}</span>
                </label>
              )
            })}
            {!shown.length && <p className="px-3 py-2 text-sm text-faint">No client matches.</p>}
          </div>
        </div>
      </Field>
    </>
  )
}

function RemoveDialog({ person, onClose, onRemoved }: { person: UserRow; onClose: () => void; onRemoved: () => void }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  return (
    <Dialog
      title={`Remove ${person.name}?`}
      onClose={onClose}
      footer={
        <>
          {err && <span className="mr-auto text-sm text-fail">{err}</span>}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy} icon={<Trash2 size={16} />} onClick={async () => {
            setBusy(true)
            try { await removeUser(person.email); onRemoved() } catch (e) { setErr((e as Error).message); setBusy(false) }
          }}>{busy ? 'Removing…' : 'Remove'}</Button>
        </>
      }
    >
      <p className="text-sm text-muted">{person.email} will be signed out and can no longer open the QA Tool. Their sheets, and their name as owner, stay as they are.</p>
    </Dialog>
  )
}
