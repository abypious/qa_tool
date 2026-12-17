import { useEffect, useMemo, useState } from 'react'
import { MessageSquare, AlertCircle, FilePlus2, FileSpreadsheet, FileX2, LogIn, Pencil, Plus, Search, Settings2, Trash2, UserCog, X } from 'lucide-react'
import { go } from '../App.tsx'
import { listUsers, removeUser, saveUser, useMe, userActivity, type Activity, type Role, type UserRow } from '../lib/auth.ts'
import { ENVIRONMENTS, loadClients } from '../lib/clients.ts'
import { Button, cx, Dialog, Field, IconButton, inputCls, Toast , Skeleton, SkeletonRows, SortTh, sortRows, useSort } from '../components/ui.tsx'

/** People who may sign in, and what each of them did. Admins manage the list; everyone sees their own activity. */
export function UsersView() {
  const me = useMe()!
  const admin = me.role === 'admin'
  const [rows, setRows] = useState<UserRow[] | null>(null)
  const [error, setError] = useState('')
  const [q, setQ] = useState('')
  const [selected, setSelected] = useState(me.email)
  const [editing, setEditing] = useState<UserRow | 'new' | null>(null)
  const [removing, setRemoving] = useState<UserRow | null>(null)
  const [toast, setToast] = useState('')
  const [tick, setTick] = useState(0)

  const load = () => {
    if (!admin) return
    listUsers().then((l) => { setRows(l.users); setError(''); setTick((t) => t + 1) }, (e: Error) => setError(e.message))
  }
  useEffect(load, [admin])

  const [sort, onSort] = useSort('users', { key: 'name', dir: 'asc' })
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return sortRows((rows ?? []).filter((u) => !s || `${u.name} ${u.email}`.toLowerCase().includes(s)), sort, (u, k) =>
      k === 'role' ? u.role : k === 'login' ? u.lastLogin : k === 'activity' ? u.lastActivity?.at : u.name)
  }, [rows, q, sort])
  const person = rows?.find((u) => u.email === selected)

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col overflow-auto px-8 py-6">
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

        {admin && (
          <>
            <div className="mt-4 flex h-10 w-80 items-center gap-2 rounded-full bg-pill px-4">
              <Search size={16} className="text-muted" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people" className="flex-1 bg-transparent text-sm outline-none" />
              {q && <button onClick={() => setQ('')} aria-label="Clear search" className="text-muted"><X size={14} /></button>}
            </div>
            {!rows && !error && <div className="mt-4"><SkeletonRows rows={4} /></div>}
            {rows && (
              <table className="mt-4 w-full table-fixed text-sm">
                <thead>
                  <tr className="border-b border-line text-left text-xs text-muted">
                    <SortTh label="Name" k="name" sort={sort} onSort={onSort} className="w-[30%] px-3 py-2" />
                    <SortTh label="Role" k="role" sort={sort} onSort={onSort} className="w-[12%] px-3 py-2" />
                    <SortTh label="Last sign-in" k="login" sort={sort} onSort={onSort} firstDir="desc" className="w-[16%] px-3 py-2" />
                    <SortTh label="Last activity" k="activity" sort={sort} onSort={onSort} firstDir="desc" className="px-3 py-2" />
                    <th className="w-24" />
                  </tr>
                </thead>
                <tbody>
                  {shown.map((u) => (
                    <tr
                      key={u.email}
                      onClick={() => setSelected(u.email)}
                      className={cx('group cursor-pointer border-b border-line', selected === u.email ? 'bg-primary-soft/60' : 'hover:bg-hover')}
                    >
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-3">
                          <Avatar name={u.name} />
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
            )}
          </>
        )}
        {!admin && <ActivityList email={me.email} />}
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
          person={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={(name, isNew) => { setEditing(null); setToast(isNew ? `${name} can now sign in` : `${name} saved`); load() }}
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

function ActivityList({ email }: { email: string }) {
  const [items, setItems] = useState<Activity[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { userActivity(email).then(setItems, (e: Error) => setError(e.message)) }, [email])
  if (error) return <p className="mt-4 text-sm text-fail">{error}</p>
  if (!items) return <div className="mt-4 space-y-3">{Array.from({ length: 5 }, (_, i) => <div key={i} className="flex items-center gap-3"><Skeleton className="h-8 w-8 rounded-full" /><Skeleton className="h-4 flex-1" style={{ maxWidth: `${70 - i * 8}%` }} /></div>)}</div>
  if (!items.length) return <p className="mt-4 text-sm text-faint">No activity yet.</p>
  let day = ''
  return (
    <ol className="mt-2">
      {items.map((a, i) => {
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

function Avatar({ name }: { name: string }) {
  const initials = name.split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase()
  return <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#e8f0fe] text-xs font-medium text-[#1967d2]">{initials || '?'}</span>
}

function RolePill({ role, clients, envs }: { role: Role; clients?: string[]; envs?: string[] }) {
  const scope = [...(envs ?? []).map((e) => `all ${e}`), ...(clients ?? [])].join(', ')
  if (role === 'reviewer') return <span title={`Can read and comment on the sheets of: ${scope}`} className="inline-block max-w-full truncate rounded-full bg-[#e8f0fe] px-2 py-0.5 text-xs text-[#1967d2]">Reviewer · {scope}</span>
  return <span className={cx('rounded-full px-2 py-0.5 text-xs', role === 'admin' ? 'bg-part-soft text-part' : 'bg-pill text-muted')}>{role === 'admin' ? 'Admin' : 'Member'}</span>
}

function PersonDialog({ person, onClose, onSaved }: { person?: UserRow; onClose: () => void; onSaved: (name: string, isNew: boolean) => void }) {
  const me = useMe()!
  const [email, setEmail] = useState(person?.email ?? '')
  const [name, setName] = useState(person?.name ?? '')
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
      title={person ? `Edit ${person.name}` : 'Add a person'}
      onClose={onClose}
      footer={
        <>
          {err && <span className="mr-auto text-sm text-fail">{err}</span>}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy || !email.trim() || !name.trim() || (role === 'reviewer' && !clients.length && !envs.length)} onClick={save}>{busy ? 'Saving…' : person ? 'Save' : 'Add'}</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Google account email" hint="They sign in with Google using exactly this address.">
          <input className={inputCls} type="email" value={email} disabled={!!person} onChange={(e) => setEmail(e.target.value)} placeholder="name@tarento.com" autoFocus={!person} />
        </Field>
        <Field label="Name" hint="Shown as the owner of their sheets and library steps.">
          <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sandra" autoFocus={!!person} />
        </Field>
        <Field label="Role" hint={self ? 'You cannot remove your own admin role here; ask another admin.' : role === 'reviewer' ? 'Someone from the client: can only read their client’s sheets and comment on them. No editing, downloading or anything else.' : 'Admins can add and remove people and see everyone’s activity.'}>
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
