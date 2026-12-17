import { useState } from 'react'
import { CheckCircle2, CornerDownRight, RotateCcw } from 'lucide-react'
import { Button, cx } from './ui.tsx'
import { replyComment, resolveComment, when, type Comment } from '../lib/comments.ts'

/** One comment with its answers; a reply box; Resolve / Reopen for the team. */
export function CommentThread({ c, canResolve, onChange, onCase, header }: {
  c: Comment
  canResolve: boolean
  onChange: (c: Comment) => void
  /** Click on the test case ID (e.g. to show that row). */
  onCase?: (caseId: string) => void
  header?: React.ReactNode
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState(false)

  const act = async (fn: () => Promise<Comment>) => {
    setBusy(true)
    setErr('')
    try { onChange(await fn()); setText(''); setOpen(false) } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <div className={cx('rounded-2xl border bg-white p-4 text-sm', c.resolved ? 'border-line opacity-75' : 'border-line')}>
      {header}
      <div className="flex flex-wrap items-center gap-2">
        {c.tcId
          ? <button type="button" onClick={() => onCase?.(c.caseId)} className="rounded-md bg-pill px-1.5 py-0.5 font-mono text-xs text-ink hover:bg-primary-soft">{c.tcId}</button>
          : <span className="rounded-md bg-pill px-1.5 py-0.5 text-xs text-muted">Whole sheet</span>}
        <Who name={c.byName} reviewer={c.reviewer} />
        <span className="text-xs text-faint" title={new Date(c.at).toLocaleString()}>{when(c.at)}</span>
        {c.resolved && <span className="ml-auto flex items-center gap-1 text-xs text-pass"><CheckCircle2 size={14} /> Resolved by {c.resolved.byName}</span>}
      </div>
      <p className="mt-2 whitespace-pre-wrap text-ink">{c.text}</p>
      {c.replies.length > 0 && (
        <ul className="mt-3 space-y-2 border-l-2 border-line pl-3">
          {c.replies.map((r) => (
            <li key={r.id}>
              <div className="flex items-center gap-2"><Who name={r.byName} reviewer={r.reviewer} /><span className="text-xs text-faint" title={new Date(r.at).toLocaleString()}>{when(r.at)}</span></div>
              <p className="mt-0.5 whitespace-pre-wrap text-ink">{r.text}</p>
            </li>
          ))}
        </ul>
      )}
      {open ? (
        <div className="mt-3">
          <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder="Write a reply" className="w-full rounded-lg border border-line px-3 py-2 text-sm focus:border-primary focus:outline-none" />
          <div className="mt-1.5 flex items-center gap-2">
            {err && <span className="text-xs text-fail">{err}</span>}
            <Button className="ml-auto" onClick={() => { setOpen(false); setText('') }}>Cancel</Button>
            <Button variant="primary" disabled={busy || !text.trim()} onClick={() => void act(() => replyComment(c.id, text))}>{busy ? 'Sending…' : 'Reply'}</Button>
          </div>
        </div>
      ) : (
        <div className="mt-2 flex items-center gap-1">
          <Button icon={<CornerDownRight size={16} />} onClick={() => setOpen(true)}>Reply</Button>
          {canResolve && (c.resolved
            ? <Button icon={<RotateCcw size={16} />} disabled={busy} onClick={() => void act(() => resolveComment(c.id, false))}>Reopen</Button>
            : <Button icon={<CheckCircle2 size={16} />} disabled={busy} onClick={() => void act(() => resolveComment(c.id, true))}>Resolve</Button>)}
          {err && <span className="text-xs text-fail">{err}</span>}
        </div>
      )}
    </div>
  )
}

function Who({ name, reviewer }: { name: string; reviewer: boolean }) {
  return (
    <span className="flex items-center gap-1.5 font-medium">
      {name}
      {reviewer && <span className="rounded-full bg-[#e8f0fe] px-1.5 text-[11px] font-normal text-[#1967d2]">Client reviewer</span>}
    </span>
  )
}
