import { useEffect, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, Loader2, Send } from 'lucide-react'
import { CLIENT_ID, loadGis } from '../lib/drive.ts'
import { accessPass, LOGIN_NOTICE, sendAccessRequest, signInWithGoogle, type AccessPass } from '../lib/auth.ts'
import { api } from '../lib/store.ts'
import { AutoText, Button, Field, inputCls } from '../components/ui.tsx'

/** Error sent back by the sign-in redirect (?signin_error=…); removed from the address once read. */
function takeRedirectError(): string {
  const q = new URLSearchParams(location.search)
  const e = q.get('signin_error') ?? ''
  if (e) history.replaceState(null, '', location.pathname + location.hash)
  return e
}

/** Sent back from a Google sign-in that is not on the list (?request_access=1); removed from the address once read. */
function takeRequestFlag(): boolean {
  const on = new URLSearchParams(location.search).has('request_access')
  if (on) history.replaceState(null, '', location.pathname + location.hash)
  return on
}

/** A one-time message for this screen (e.g. after deleting your details). */
function takeNotice(): string {
  try { const n = sessionStorage.getItem(LOGIN_NOTICE) ?? ''; sessionStorage.removeItem(LOGIN_NOTICE); return n } catch { return '' }
}

/** First screen: only people on the Users list get past it. */
export function Login() {
  const btn = useRef<HTMLDivElement>(null)
  const [error, setError] = useState(takeRedirectError)
  const [notice] = useState(takeNotice)
  const [busy, setBusy] = useState(false)
  /** true: Google sign-in page with Drive access kept by the server; false: Google's popup button. */
  const [redirect, setRedirect] = useState<boolean | null>(null)
  /** Signed in with Google but not on the list: who they are, to ask for access. */
  const [asking, setAsking] = useState<Extract<AccessPass, { pass: true }>>()
  const checkPass = () => accessPass().then((a) => { if (a.pass) { setAsking(a); setError('') } }, () => undefined)

  useEffect(() => {
    api<{ redirect: boolean }>('/auth/config').then((c) => setRedirect(c.redirect), () => setRedirect(false))
    if (takeRequestFlag()) void checkPass()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Fallback without the server's client secret: Google's own button (popup).
  useEffect(() => {
    if (redirect !== false) return
    let gone = false
    loadGis()
      .then(() => {
        if (gone || !btn.current) return
        window.google!.accounts.id.initialize({
          client_id: CLIENT_ID,
          ux_mode: 'popup',
          callback: async (r) => {
            if (!r.credential) return setError('Google sign-in did not complete. Try again.')
            setBusy(true)
            setError('')
            try {
              await signInWithGoogle(r.credential)
            } catch (e) {
              setError((e as Error).message)
              setBusy(false)
              void checkPass() // not on the list: offer to ask for access
            }
          },
        })
        window.google!.accounts.id.renderButton(btn.current, { theme: 'outline', size: 'large', shape: 'pill', text: 'signin_with', width: 280 })
      })
      .catch((e: Error) => setError(e.message))
    return () => { gone = true }
  }, [redirect])

  const start = (switchAccount = false) => {
    setBusy(true)
    const back = encodeURIComponent(location.hash || '#/')
    location.href = `/api/auth/start?back=${back}${switchAccount ? '&switch=1' : ''}`
  }

  if (asking) return <RequestAccess who={asking} onOther={() => { setAsking(undefined); if (redirect) start(true) }} />

  return (
    <div className="grid h-full place-items-center p-6">
      <div className="w-full max-w-sm rounded-3xl bg-surface p-8 text-center shadow-[0_1px_3px_rgba(0,0,0,.15)]">
        <img src="/favicon.svg" alt="" className="mx-auto h-12 w-12" />
        <h1 className="mt-3 text-[24px] text-ink">QA Tool</h1>
        <p className="mt-1 text-sm text-muted">Sign in with the Google account your admin added.</p>
        <div className="mt-6 flex min-h-11 flex-col items-center justify-center gap-3">
          {busy && <span className="flex items-center gap-2 text-sm text-muted"><Loader2 size={16} className="animate-spin" /> Signing in…</span>}
          {redirect === true && !busy && (
            <>
              <button onClick={() => start()} className="flex h-11 w-[280px] items-center justify-center gap-3 rounded-full border border-line bg-white text-sm font-medium text-ink hover:bg-hover">
                <GoogleG /> Sign in with Google
              </button>
              <button onClick={() => start(true)} className="text-xs text-primary hover:underline">Use another Google account</button>
            </>
          )}
          {/* Google's popup button stays mounted once drawn; hidden while signing in. */}
          {redirect === false && <div ref={btn} className={busy ? 'hidden' : ''} />}
        </div>
        {notice && <p className="mt-4 flex items-start gap-2 rounded-xl bg-pass-soft px-3 py-2 text-left text-sm text-pass" role="status"><CheckCircle2 size={16} className="mt-0.5 shrink-0" /> {notice}</p>}
        {error && <p className="mt-4 flex items-start gap-2 rounded-xl bg-fail-soft px-3 py-2 text-left text-sm text-fail"><AlertCircle size={16} className="mt-0.5 shrink-0" /> {error}</p>}
      </div>
    </div>
  )
}

/** Someone who signed in with Google but is not on the users list asks an admin for access. */
function RequestAccess({ who, onOther }: { who: Extract<AccessPass, { pass: true }>; onOther: () => void }) {
  const [name, setName] = useState(who.request?.name || who.name)
  const [reason, setReason] = useState(who.request?.reason ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [sent, setSent] = useState<string | null>(who.request?.at ?? null)
  const [editing, setEditing] = useState(!who.request)
  const send = async () => {
    if (!name.trim()) return setErr('Give your name.')
    if (reason.trim().length < 5) return setErr('Say briefly why you need access.')
    setBusy(true); setErr('')
    try { const r = await sendAccessRequest(name.trim(), reason.trim()); setSent(r.at); setEditing(false) } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="w-full max-w-md rounded-3xl bg-surface p-8 shadow-[0_1px_3px_rgba(0,0,0,.15)]">
        <div className="text-center">
          <img src="/favicon.svg" alt="" className="mx-auto h-12 w-12" />
          <h1 className="mt-3 text-[24px] text-ink">Request access</h1>
          <p className="mt-1 text-sm text-muted"><b className="text-ink">{who.email}</b> is not on the QA Tool’s list of users yet.</p>
        </div>
        {!editing && sent ? (
          <div className="mt-6 space-y-4">
            <p className="flex items-start gap-2 rounded-xl bg-pass-soft px-3 py-2.5 text-sm text-pass"><CheckCircle2 size={18} className="mt-0.5 shrink-0" /> Request sent {new Date(sent).toLocaleString()}. An admin will review it; once they add you, sign in again.</p>
            <dl className="space-y-1 text-sm"><dt className="text-xs text-muted">Name</dt><dd>{name}</dd><dt className="pt-1 text-xs text-muted">Reason</dt><dd className="whitespace-pre-wrap">{reason}</dd></dl>
            <div className="flex justify-between"><Button onClick={onOther}>Use another Google account</Button><Button variant="outline" onClick={() => setEditing(true)}>Change request</Button></div>
          </div>
        ) : (
          <form className="mt-6 space-y-3" onSubmit={(e) => { e.preventDefault(); void send() }}>
            <Field label="Email"><input className={inputCls} value={who.email} readOnly disabled /></Field>
            <Field label="Name"><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus /></Field>
            <Field label="Reason"><AutoText className="w-full rounded-lg border border-line px-3 py-2 text-sm focus:border-primary focus:outline-none" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={600} placeholder="e.g. QA of the QK Tile interfaces" aria-label="Reason" maxHeight={200} /></Field>
            {err && <p className="flex items-start gap-2 rounded-xl bg-fail-soft px-3 py-2 text-sm text-fail"><AlertCircle size={16} className="mt-0.5 shrink-0" /> {err}</p>}
            <div className="flex justify-between pt-1">
              <Button type="button" onClick={onOther}>Use another Google account</Button>
              <Button variant="primary" type="submit" disabled={busy} icon={busy ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}>{busy ? 'Sending…' : sent ? 'Update request' : 'Send request'}</Button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}

function GoogleG() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.1C12.5 13.6 17.8 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.1 24.6c0-1.6-.1-3.1-.4-4.6H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.8c4.3-4 6.9-9.9 6.9-17.1z" />
      <path fill="#FBBC05" d="M10.6 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.8c-2.1 1.4-4.8 2.3-8.5 2.3-6.2 0-11.5-4.1-13.4-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z" />
    </svg>
  )
}
