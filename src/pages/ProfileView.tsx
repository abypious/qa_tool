import { useEffect, useState } from 'react'
import { AlertTriangle, Check, Loader2, Trash2 } from 'lucide-react'
import { Button, cx, Dialog, Field, inputCls, Skeleton, SkeletonRows } from '../components/ui.tsx'
import { deleteMyDetails, loadProfile, setMyAvatar, useMe, type MyProfile } from '../lib/auth.ts'
import { Avatar } from '../components/Avatar.tsx'
import { AVATARS, avatarFor, type AvatarId } from '../lib/avatars.ts'
import { listDocs } from '../lib/store.ts'
import { ownerOf } from '../lib/types.ts'
import { ActivityList } from './UsersView.tsx'

const ROLE = { admin: 'Admin', member: 'Member', reviewer: 'Client reviewer' } as const
const when = (at: string | null | undefined) => (at ? new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—')

/** Your own details as the tool keeps them, your recent activity, and a way to delete them. */
export function ProfileView() {
  const [me, setMe] = useState<MyProfile | null>(null)
  const [error, setError] = useState('')
  /** Sheets with you as owner (team only; reviewers own none). */
  const [owned, setOwned] = useState<number | null>(null)
  const [deleting, setDeleting] = useState(false)
  /** Signed-in state: changes at once when a picture is picked. */
  const live = useMe()

  useEffect(() => {
    loadProfile().then((p) => {
      setMe(p)
      if (p.role !== 'reviewer') listDocs().then((l) => setOwned(l.filter((d) => ownerOf(d) === p.name).length), () => undefined)
    }, (e: Error) => setError(e.message))
  }, [])

  if (error) return <p className="m-8 rounded-lg bg-fail-soft p-3 text-sm text-fail">{error}</p>
  if (!me) return <div className="px-8 py-6"><Skeleton className="h-8 w-48" /><div className="mt-6"><SkeletonRows /></div></div>

  const scope = [...(me.envs ?? []).map((e) => `all ${e} clients`), ...(me.clients ?? [])].join(', ')
  const rows: [string, string][] = [
    ['Name', me.name],
    ['Google account', me.email],
    ['Role', ROLE[me.role]],
    ...(me.role === 'reviewer' ? [['Sees the sheets of', scope || '—'] as [string, string]] : []),
    ['Added by', `${me.addedBy || '—'}${me.addedAt ? `, ${when(me.addedAt)}` : ''}`],
    ['Last sign-in', when(me.lastLogin)],
    ['Comments and replies written', String(me.comments)],
    ...(me.role !== 'reviewer' ? [['Sheets you own', owned === null ? '…' : String(owned)] as [string, string]] : []),
  ]

  return (
    <div className="min-h-0 flex-1 overflow-auto px-8 py-6">
      <h1 className="text-[26px]">Your profile</h1>
      <p className="mt-1 text-muted">What the QA Tool keeps about you. {me.role === 'admin' ? 'Change names and roles on the Users page.' : 'To change your name or role, ask an admin.'}</p>

      <div className={cx('mt-6 grid gap-6', me.role === 'admin' ? 'lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]' : 'max-w-2xl')}>
        <div className="space-y-6">
          <section className="rounded-3xl border border-line p-6" aria-label="Your details">
            <div className="flex items-center gap-4">
              <Avatar who={{ ...me, avatar: live?.avatar ?? me.avatar }} size="h-20 w-20" />
              <div className="min-w-0">
                <div className="truncate text-lg">{me.name}</div>
                <div className="truncate text-sm text-muted">{me.email}</div>
                <span className="mt-1 inline-block rounded-full bg-[#e8f0fe] px-2.5 py-0.5 text-xs text-[#1967d2]">{ROLE[me.role]}</span>
              </div>
            </div>
            <dl className="mt-5 divide-y divide-line/70 text-sm">
              {rows.map(([k, v]) => (
                <div key={k} className="grid grid-cols-[11rem_1fr] gap-3 py-2">
                  <dt className="text-muted">{k}</dt>
                  <dd className="break-words">{v}</dd>
                </div>
              ))}
            </dl>
          </section>

          <AvatarPicker current={avatarFor({ ...me, avatar: live?.avatar ?? me.avatar })} chosen={!!(live?.avatar ?? me.avatar)} />

          <section className="rounded-3xl border border-[#f4c7c3] bg-fail-soft/30 p-6" aria-label="Delete my details">
            <h2 className="flex items-center gap-2 font-medium text-fail"><AlertTriangle size={18} /> Delete my details</h2>
            <p className="mt-2 text-sm text-muted">Removes you from the QA Tool. You are signed out and can no longer sign in, unless an admin adds you again.</p>
            {me.fixedAdmin
              ? <p className="mt-3 rounded-xl bg-white p-3 text-sm text-muted">Your admin access is set in the server settings (ADMIN_EMAILS), so it can’t be deleted here. Ask whoever runs the server to remove your email from it first.</p>
              : <div className="mt-4"><button onClick={() => setDeleting(true)} className="flex h-10 items-center gap-2 rounded-full border border-fail px-5 text-sm font-medium text-fail hover:bg-fail-soft"><Trash2 size={16} /> Delete my details…</button></div>}
          </section>
        </div>

        {/* Activity is shown to admins only. */}
        {me.role === 'admin' && (
          <section className="min-w-0 rounded-3xl border border-line p-6" aria-label="Your activity">
            <h2 className="font-medium">Your activity</h2>
            <p className="text-xs text-faint">This month and last</p>
            <ActivityList email={me.email} items={me.activity} />
          </section>
        )}
      </div>

      {deleting && <DeleteDialog me={me} onClose={() => setDeleting(false)} />}
    </div>
  )
}

/** Pick your picture: calm scenes drawn in the app. Saved at once. */
function AvatarPicker({ current, chosen }: { current: AvatarId; chosen: boolean }) {
  const [saving, setSaving] = useState<AvatarId | null>(null)
  const [err, setErr] = useState('')
  const pick = async (id: AvatarId) => {
    if (id === current && chosen) return
    setSaving(id); setErr('')
    try { await setMyAvatar(id) } catch (e) { setErr((e as Error).message) } finally { setSaving(null) }
  }
  return (
    <section className="rounded-3xl border border-line p-6" aria-label="Your picture">
      <h2 className="font-medium">Your picture</h2>
      <p className="text-xs text-faint">{chosen ? 'Shown next to your name. Pick another any time.' : 'Picked for you. Choose the one you like.'}</p>
      <div className="mt-4 grid grid-cols-6 gap-3" role="radiogroup" aria-label="Pictures">
        {AVATARS.map((a) => {
          const on = a.id === current
          return (
            <button key={a.id} role="radio" aria-checked={on} aria-label={a.label} title={a.label} onClick={() => void pick(a.id)} disabled={!!saving}
              className={cx('relative grid place-items-center rounded-full p-0.5 transition-transform hover:scale-110 disabled:cursor-wait', on ? 'ring-2 ring-primary ring-offset-2' : '')}>
              <Avatar id={a.id} size="h-11 w-11" />
              {saving === a.id && <span className="absolute inset-0 grid place-items-center rounded-full bg-white/60"><Loader2 size={16} className="animate-spin text-primary" /></span>}
              {on && !saving && <span className="absolute -right-0.5 -bottom-0.5 grid h-4 w-4 place-items-center rounded-full bg-primary text-white"><Check size={11} strokeWidth={3} /></span>}
            </button>
          )
        })}
      </div>
      {err && <p className="mt-2 text-xs text-fail" role="alert">{err}</p>}
    </section>
  )
}

function DeleteDialog({ me, onClose }: { me: MyProfile; onClose: () => void }) {
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const match = typed.trim().toLowerCase() === me.email
  const go = async () => {
    setBusy(true); setErr('')
    try { await deleteMyDetails(typed) } catch (e) { setErr((e as Error).message); setBusy(false) }
  }
  return (
    <Dialog
      title="Delete your details?"
      onClose={() => { if (!busy) onClose() }}
      footer={<>
        {err && <span className="mr-auto text-sm text-fail" role="alert">{err}</span>}
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" className="bg-fail hover:bg-[#a50e0e]" disabled={!match || busy} onClick={() => void go()} icon={busy ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />}>
          {busy ? 'Deleting…' : 'Delete my details'}
        </Button>
      </>}
    >
      <div className="space-y-3 text-sm">
        <div>
          <p className="font-medium">Deleted</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted">
            <li>Your entry in the users list: you can no longer sign in</li>
            <li>Your activity history</li>
            <li>Your saved Google Drive sign-in{me.role === 'reviewer' ? '' : ' (the Google Sheets you made stay in your Drive)'}</li>
            <li>Any open access request</li>
          </ul>
        </div>
        <div>
          <p className="font-medium">Kept</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted">
            <li>Your comments and replies, shown as written by “Former user”</li>
            {me.role !== 'reviewer' && <li>QA sheets and library steps: they are the team’s work (an admin can change their owner)</li>}
          </ul>
        </div>
        <Field label={`Type your email (${me.email}) to confirm`}>
          <input className={inputCls} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={me.email} autoFocus autoComplete="off" spellCheck={false} />
        </Field>
      </div>
    </Dialog>
  )
}
