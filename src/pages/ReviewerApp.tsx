import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, FileSpreadsheet, List, LogOut, MessageSquare, Table2, X } from 'lucide-react'
import { go, type Route } from '../App.tsx'
import { Button, cx, IconButton, SkeletonRows, SortTh, sortRows, StatusPill, useSort } from '../components/ui.tsx'
import { CommentThread } from '../components/CommentThread.tsx'
import { SheetView } from '../components/SheetView.tsx'
import { signOut, useMe } from '../lib/auth.ts'
import { addComment, listComments, type Comment } from '../lib/comments.ts'
import { api, listDocs, loadImages } from '../lib/store.ts'
import { progress, sheetFileName, type Evidence, type QaDoc, type TestCase } from '../lib/types.ts'

/**
 * What a client reviewer sees: their client's sheets, read only, and comments. The server enforces the
 * same: a reviewer gets no other sheet and cannot change anything (server/access.ts).
 */
export function ReviewerApp({ route }: { route: Route }) {
  const me = useMe()!
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-3 px-6 py-3">
        <img src="/favicon.svg" alt="" className="h-8 w-8" />
        <span className="text-xl text-muted">QA Tool</span>
        <span className="max-w-[50vw] truncate rounded-full bg-[#e8f0fe] px-2.5 py-0.5 text-xs text-[#1967d2]">Reviewer · {[...(me.envs ?? []).map((e) => `all ${e} clients`), ...(me.clients ?? [])].join(', ')}</span>
        <div className="ml-auto flex items-center gap-2 text-sm">
          <span className="text-right"><span className="block">{me.name}</span><span className="block text-xs text-faint">{me.email}</span></span>
          <IconButton label="Sign out" onClick={() => void signOut()}><LogOut size={16} /></IconButton>
        </div>
      </header>
      <main className="mx-3 mb-3 flex min-h-0 flex-1 flex-col rounded-3xl bg-surface">
        {route.page === 'qa' ? <ReviewSheet key={route.id} id={route.id} /> : <SheetList />}
      </main>
    </div>
  )
}

function SheetList() {
  const [docs, setDocs] = useState<QaDoc[] | null>(null)
  const [comments, setComments] = useState<Comment[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    listDocs().then(setDocs, (e: Error) => { setError(e.message); setDocs([]) })
    listComments().then(setComments, () => undefined)
  }, [])
  const [sort, onSort] = useSort('review-sheets', { key: 'modified', dir: 'desc' })
  const shown = sortRows(docs ?? [], sort, (d, k) => (k === 'name' ? sheetFileName(d) : k === 'client' ? d.client : k === 'comments' ? comments.filter((c) => c.sheetId === d.id).length : d.updatedAt))
  return (
    <div className="min-h-0 flex-1 overflow-auto px-8 py-6">
      <h1 className="text-[26px]">Sheets to review</h1>
      <p className="mt-1 text-muted">Open a sheet to read it and leave comments on a test case or on the whole sheet. The QA team sees your comments and answers them.</p>
      {error && <p className="mt-4 rounded-lg bg-fail-soft p-3 text-sm text-fail">{error}</p>}
      {!docs ? <div className="mt-4"><SkeletonRows /></div> : !docs.length ? <p className="mt-10 text-center text-muted">No sheets for your client yet.</p> : (
        <table className="mt-4 w-full table-fixed text-left text-sm">
          <thead>
            <tr className="border-b border-line">
              <SortTh label="Name" k="name" sort={sort} onSort={onSort} className="px-4 py-3" />
              <SortTh label="Client" k="client" sort={sort} onSort={onSort} className="w-48 px-3 py-3" />
              <th className="w-40 px-3 py-3 font-normal">Results</th>
              <SortTh label="Comments" k="comments" sort={sort} onSort={onSort} firstDir="desc" className="w-32 px-3 py-3" />
              <SortTh label="Modified" k="modified" sort={sort} onSort={onSort} firstDir="desc" className="w-36 px-3 py-3" />
            </tr>
          </thead>
          <tbody>
            {shown.map((d) => {
              const p = progress(d)
              const mine = comments.filter((c) => c.sheetId === d.id)
              const open = mine.filter((c) => !c.resolved).length
              return (
                <tr key={d.id} onClick={() => go({ page: 'qa', id: d.id })} className="cursor-pointer border-b border-line hover:bg-hover">
                  <td className="px-4 py-2.5"><div className="flex items-center gap-3"><FileSpreadsheet size={20} className="shrink-0 text-[#188038]" /><span className="truncate">{sheetFileName(d)}</span></div></td>
                  <td className="truncate px-3 text-muted">{d.client}</td>
                  <td className="px-3 text-xs text-muted">{p.passed} passed · {p.failed} failed · {p.open} open</td>
                  <td className="px-3 text-muted">{mine.length ? <span className="flex items-center gap-1"><MessageSquare size={14} /> {mine.length}{open ? ` (${open} open)` : ''}</span> : '—'}</td>
                  <td className="px-3 whitespace-nowrap text-muted">{new Date(d.updatedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}

function ReviewSheet({ id }: { id: string }) {
  const [doc, setDoc] = useState<QaDoc | null>(null)
  const [error, setError] = useState('')
  const [images, setImages] = useState<Record<string, Evidence>>({})
  const [comments, setComments] = useState<Comment[]>([])
  const [target, setTarget] = useState<TestCase | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [viewing, setViewing] = useState<Evidence | null>(null)
  const [showResolved, setShowResolved] = useState(false)
  // Sheet view: the sheet as it is shared (Sheet1 + screenshot tabs); list view: steps one after another.
  const [view, setView] = useState<'sheet' | 'list'>(() => (localStorage.getItem('qa.review.view') === 'list' ? 'list' : 'sheet'))
  const pickView = (v: 'sheet' | 'list') => { setView(v); localStorage.setItem('qa.review.view', v) }
  /** The sheet with the screenshots loaded so far (for the sheet view's screenshot tabs). */
  const withImages = useMemo(() => (doc ? { ...doc, evidence: doc.evidence.map((e) => images[e.id] ?? e) } : null), [doc, images])

  useEffect(() => {
    api<QaDoc>(`/sheets/${id}?images=0`).then((d) => {
      setDoc(d)
      void loadImages(d.id, d.evidence, (e) => setImages((m) => ({ ...m, [e.id]: e })))
    }, (e: Error) => setError(e.message))
    listComments(id).then(setComments, () => undefined)
  }, [id])

  const byCase = useMemo(() => {
    const m = new Map<string, number>()
    for (const c of comments) if (c.caseId && !c.resolved) m.set(c.caseId, (m.get(c.caseId) ?? 0) + 1)
    return m
  }, [comments])
  const shown = comments.filter((c) => (showResolved || !c.resolved) && (!target || c.caseId === target.id)).sort((a, b) => b.at.localeCompare(a.at))
  const update = (c: Comment) => setComments((l) => l.map((x) => (x.id === c.id ? c : x)))

  const send = async () => {
    setBusy(true)
    setError('')
    try {
      const c = await addComment(id, text, target?.id)
      setComments((l) => [...l, c])
      setText('')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (!doc) return error ? <p className="m-8 rounded-lg bg-fail-soft p-3 text-sm text-fail">{error}</p> : <div className="p-8"><SkeletonRows /></div>
  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 px-6 pt-5 pb-3">
          <IconButton label="Back to the list" onClick={() => go({ page: 'home' })}><ArrowLeft size={18} /></IconButton>
          <div className="min-w-0">
            <h1 className="truncate text-lg">{sheetFileName(doc)}</h1>
            <p className="text-xs text-muted">{doc.client} · {doc.flow}{doc.ticketNo ? ` · Ticket #${doc.ticketNo.replace(/^#/, '')}` : ''} · read only · click a test case to comment on it</p>
          </div>
          <div className="ml-auto flex overflow-hidden rounded-full border border-line bg-surface" role="radiogroup" aria-label="Show the sheet as">
            {([['sheet', 'Sheet view', Table2], ['list', 'List view', List]] as const).map(([v, label, Icon]) => (
              <button key={v} role="radio" aria-checked={view === v} onClick={() => pickView(v)} className={cx('flex items-center gap-1.5 px-3 py-1.5 text-sm', view === v ? 'bg-primary-soft font-medium text-[#001d35]' : 'text-muted hover:bg-hover')}>
                <Icon size={15} /> {label}
              </button>
            ))}
          </div>
        </div>
        {view === 'sheet' && withImages ? (
          <div className="flex min-h-0 flex-1 flex-col border-t border-line">
            <SheetView doc={withImages} selected={target?.id} comments={byCase}
              onSelect={(caseId) => { const c = doc.steps.flatMap((x) => x.cases).find((x) => x.id === caseId) ?? null; setTarget(target?.id === caseId ? null : c) }} />
          </div>
        ) : (
        <div className="min-h-0 flex-1 overflow-auto px-6 pb-5">
        {doc.steps.map((s, i) => (
          <section key={s.id} className="mt-5">
            <h2 className="text-sm font-medium">Step {i + 1} · {s.title}</h2>
            {s.apiUsed && <p className="mt-0.5 truncate font-mono text-xs text-faint" title={s.apiUsed}>{s.apiUsed.includes('|') ? 'SFTP / connection details' : s.apiUsed.replace(/\?.*/, '')}</p>}
            <table className="mt-2 w-full table-fixed border-collapse text-sm">
              <thead>
                <tr className="bg-pill text-left text-xs text-muted">
                  <th className="w-36 px-2 py-1.5 font-medium">Test case</th>
                  <th className="px-2 py-1.5 font-medium">Input</th>
                  <th className="px-2 py-1.5 font-medium">Expected</th>
                  <th className="px-2 py-1.5 font-medium">Actual</th>
                  <th className="w-32 px-2 py-1.5 font-medium">Status</th>
                  <th className="w-28 px-2 py-1.5" />
                </tr>
              </thead>
              <tbody>
                {s.cases.map((c) => (
                  <tr key={c.id} className={cx('border-b border-line align-top', target?.id === c.id && 'bg-primary-soft/40')}>
                    <td className="px-2 py-2 font-mono text-xs">{c.tcId}</td>
                    <td className="px-2 py-2 break-words whitespace-pre-wrap">{c.input}</td>
                    <td className="px-2 py-2 break-words whitespace-pre-wrap">{c.expected}</td>
                    <td className="px-2 py-2 break-words whitespace-pre-wrap">
                      {c.actual}
                      {c.evidence.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {c.evidence.map((eid) => {
                            const e = images[eid]
                            return e?.dataUrl
                              ? <button key={eid} onClick={() => setViewing(e)} className="h-14 w-20 overflow-hidden rounded border border-line"><img src={e.dataUrl} alt={e.name} className="h-full w-full object-cover" /></button>
                              : <span key={eid} className="h-14 w-20 animate-pulse rounded bg-pill" />
                          })}
                        </div>
                      )}
                    </td>
                    <td className="px-2 py-2"><StatusPill status={c.status} />{c.remarks && <p className="mt-1 text-xs text-muted">{c.remarks}</p>}</td>
                    <td className="px-2 py-2 text-right">
                      <Button className="h-8 px-2" icon={<MessageSquare size={14} />} onClick={() => setTarget(target?.id === c.id ? null : c)}>{byCase.get(c.id) ?? 'Comment'}</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
        </div>
        )}
      </div>

      <aside className="flex w-[24rem] shrink-0 flex-col border-l border-line">
        <div className="px-4 pt-5">
          <div className="flex items-center gap-2">
            <h2 className="font-medium">Comments</h2>
            <label className="ml-auto flex items-center gap-1.5 text-xs text-muted"><input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} /> Show resolved</label>
          </div>
          <div className="mt-3 rounded-2xl border border-line bg-white p-3">
            <div className="flex items-center gap-2 text-xs text-muted">
              On {target ? <span className="rounded-md bg-pill px-1.5 py-0.5 font-mono text-ink">{target.tcId}</span> : 'the whole sheet'}
              {target && <button onClick={() => setTarget(null)} className="ml-auto flex items-center gap-0.5 hover:text-ink"><X size={12} /> whole sheet</button>}
            </div>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} placeholder={target ? `What should change in ${target.tcId}?` : 'A comment on this sheet'} className="mt-2 w-full rounded-lg border border-line px-3 py-2 text-sm focus:border-primary focus:outline-none" />
            {error && <p className="text-xs text-fail">{error}</p>}
            <div className="mt-1.5 flex justify-end"><Button variant="primary" disabled={busy || !text.trim()} onClick={() => void send()}>{busy ? 'Sending…' : 'Comment'}</Button></div>
          </div>
        </div>
        <div className="min-h-0 flex-1 space-y-2 overflow-auto px-4 py-3">
          {!shown.length && <p className="pt-6 text-center text-sm text-faint">{target ? `No comments on ${target.tcId} yet.` : 'No comments yet.'}</p>}
          {shown.map((c) => (
            <CommentThread key={c.id} c={c} canResolve={false} onChange={update}
              onCase={(caseId) => setTarget(doc.steps.flatMap((s) => s.cases).find((x) => x.id === caseId) ?? null)} />
          ))}
        </div>
      </aside>

      {viewing && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-6" onClick={() => setViewing(null)}>
          <img src={viewing.dataUrl} alt={viewing.name} className="max-h-full max-w-full rounded-lg bg-white" />
        </div>
      )}
    </div>
  )
}
