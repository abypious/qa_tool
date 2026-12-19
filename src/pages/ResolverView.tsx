import { Pager, usePaged } from '../components/Pager.tsx'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Building2, CheckCircle2, Copy, ExternalLink, Hash, Link2, MessageSquare, RefreshCw, ShieldAlert, UserX } from 'lucide-react'
import { CommentThread } from '../components/CommentThread.tsx'
import { listComments, type Comment } from '../lib/comments.ts'
import { go } from '../App.tsx'
import { Button, cx, inputCls, SkeletonRows, Toast } from '../components/ui.tsx'
import { ConflictDialog } from '../components/ConflictDialog.tsx'
import { emptyClient, loadClients, saveClients, type ClientList } from '../lib/clients.ts'
import { findIssues, mergeClients, renumberRepeated, type Issue } from '../lib/issues.ts'
import { ignoredIssues, ignoreIssue, keepBoth, scanDuplicates, setClientOf } from '../lib/resolver.ts'
import { deleteDoc, getDoc, listDocsFresh, saveDoc } from '../lib/store.ts'
import { sheetFileName, type QaDoc } from '../lib/types.ts'

type Pair = { a: QaDoc; b: QaDoc }

/**
 * Everything the tool is unsure about, in one place, for anyone to fix: the same sheet saved twice,
 * one client under two names, sheets filed under a client that is not in the client list or not the one
 * their interface belongs to, sheets without a client, and test case IDs used twice in a sheet.
 */
export function ResolverView({ onChanged, onPairs, onOpenComments }: { onChanged?: () => void; onPairs?: (n: number) => void; onOpenComments?: (n: number) => void }) {
  const [tab, setTab] = useState<'issues' | 'comments'>(() => (/[?&]tab=comments/.test(location.hash) ? 'comments' : 'issues'))
  const [comments, setComments] = useState<Comment[] | null>(null)
  const loadComments = () => listComments().then(setComments, (e: Error) => { setComments([]); setError(e.message) })
  useEffect(() => { void loadComments() }, [])
  const openComments = (comments ?? []).filter((c) => !c.resolved).length
  useEffect(() => { if (comments) onOpenComments?.(openComments) }, [openComments, comments]) // eslint-disable-line react-hooks/exhaustive-deps
  const pickTab = (t: 'issues' | 'comments') => { setTab(t); history.replaceState(null, '', t === 'comments' ? '#/resolve?tab=comments' : '#/resolve') }

  const [docs, setDocs] = useState<QaDoc[] | null>(null)
  const [list, setList] = useState<ClientList | null>(null)
  const [pairs, setPairs] = useState<Pair[]>([])
  const [scanning, setScanning] = useState(true)
  const [ignored, setIgnored] = useState(ignoredIssues)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState<string>()
  const [toast, setToast] = useState<string | null>(null)
  const [resolving, setResolving] = useState<Pair | null>(null)

  const load = async () => {
    setError(undefined)
    try {
      const [d, l] = await Promise.all([listDocsFresh(), loadClients()])
      setDocs(d)
      setList(l)
      setScanning(true)
      const { removed } = await scanDuplicates(d, setPairs)
      if (removed) { setToast(`Removed ${removed} identical duplicate${removed === 1 ? '' : 's'} — kept one copy of each.`); setDocs(await listDocsFresh()) }
    } catch (e) {
      setError((e as Error).message)
      setDocs((x) => x ?? [])
    } finally {
      setScanning(false)
    }
  }
  useEffect(() => { void load() }, [])
  useEffect(() => { if (!scanning) onPairs?.(pairs.length) }, [pairs, scanning]) // eslint-disable-line react-hooks/exhaustive-deps

  const issues = useMemo(() => (docs && list ? findIssues(docs, list.clients, ignored) : []), [docs, list, ignored])
  const clientNames = useMemo(() => (list?.clients ?? []).map((c) => c.name).sort((a, b) => a.localeCompare(b)), [list])

  /** Runs a fix, then reloads the sheets and the client list so the item goes away. */
  const run = async (key: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(key)
    setError(undefined)
    try {
      await fn()
      const [d, l] = await Promise.all([listDocsFresh(), loadClients({ fresh: true })])
      setDocs(d)
      setList(l)
      setToast(done)
      onChanged?.()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }
  const ignore = (key: string) => { ignoreIssue(key); setIgnored(ignoredIssues()); onChanged?.() }
  const idsOf = (name: string) => (docs ?? []).filter((d) => d.client.trim().toLowerCase() === name.trim().toLowerCase()).map((d) => d.id)

  const openPair = async (p: Pair) => {
    setBusy(p.a.id + p.b.id)
    try {
      const [a, b] = await Promise.all([getDoc(p.a.id), getDoc(p.b.id)])
      if (!a || !b) { setPairs((x) => x.filter((q) => q.b.id !== p.b.id)); return setToast('One of the copies is no longer there.') }
      setResolving({ a, b })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy('')
    }
  }

  const count = issues.length + pairs.length
  const loading = !docs || !list
  const [footer, setFooter] = useState<HTMLElement | null>(null)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
    <div className="min-h-0 flex-1 overflow-auto px-8 py-6">
      <div className="flex items-end gap-4">
        <div>
          <h1 className="text-[26px]">Resolver</h1>
          <p className="mt-1 text-muted">Things the tool is unsure about, and comments from client reviewers. Anyone in the team can fix them here.</p>
        </div>
        <div className="ml-auto">
          <Button variant="outline" icon={<RefreshCw size={16} className={cx(scanning && 'animate-spin')} />} disabled={scanning} onClick={() => { void load(); void loadComments() }}>Check again</Button>
        </div>
      </div>
      <div className="mt-4 flex gap-1 border-b border-line" role="tablist">
        <TabButton active={tab === 'issues'} onClick={() => pickTab('issues')} icon={<ShieldAlert size={16} />} count={count}>Issues</TabButton>
        <TabButton active={tab === 'comments'} onClick={() => pickTab('comments')} icon={<MessageSquare size={16} />} count={openComments}>Review comments</TabButton>
      </div>
      {error && <p className="mt-4 rounded-lg bg-fail-soft p-3 text-sm text-fail">{error}</p>}

      {tab === 'comments' ? <CommentsTab comments={comments} footer={footer} onChange={(c) => { setComments((l) => (l ?? []).map((x) => (x.id === c.id ? c : x))); onChanged?.() }} /> : loading ? <div className="mt-6"><SkeletonRows rows={4} /></div> : !count ? (
        <div className="mx-auto mt-20 max-w-md text-center">
          <CheckCircle2 size={52} className="mx-auto text-pass" strokeWidth={1.3} />
          <h2 className="mt-4 text-lg">Nothing to resolve</h2>
          <p className="mt-1 text-muted">{scanning ? 'Still comparing duplicate sheets…' : 'Sheets, clients and test case IDs all look right.'}</p>
        </div>
      ) : (
        <div className="mt-6 space-y-6">
          {pairs.length > 0 && (
            <Section icon={<Copy size={18} />} title="Same sheet saved twice" hint="The two copies are different. Compare them side by side and merge, or keep both.">
              {pairs.map((p) => (
                <Card key={p.a.id + p.b.id}>
                  <span className="flex-1"><b>{sheetFileName(p.a)}</b> <span className="text-muted">— {p.a.client || 'no client'}</span></span>
                  <Button variant="primary" disabled={busy === p.a.id + p.b.id} onClick={() => void openPair(p)}>{busy === p.a.id + p.b.id ? 'Loading both copies…' : 'Compare & resolve'}</Button>
                </Card>
              ))}
            </Section>
          )}

          {issues.some((i) => i.kind === 'client-names') && (
            <Section icon={<Building2 size={18} />} title="One client under more than one name" hint="Pick the name to keep: the sheets are moved to it, and client list entries are merged into one.">
              {issues.filter((i): i is Extract<Issue, { kind: 'client-names' }> => i.kind === 'client-names').map((i) => (
                <ClientNames key={i.key} issue={i} busy={busy === i.key}
                  onKeep={(keep) => void run(i.key, async () => {
                    const others = i.names.map((n) => n.name).filter((n) => n !== keep)
                    await setClientOf(others.flatMap(idsOf), keep)
                    if (!list) return
                    let clients = list.clients
                    // Keeping a name that is not in the list: the listed entry takes that name.
                    const listed = i.names.filter((n) => n.listed).map((n) => n.name)
                    if (listed.length && !listed.includes(keep)) clients = clients.map((c) => (c.name === listed[0] ? { ...c, name: keep } : c))
                    const merged = mergeClients(clients, keep, others)
                    if (merged !== list.clients) await saveClients({ ...list, clients: merged })
                  }, `Everything is now under “${keep}”.`)}
                  onIgnore={() => ignore(i.key)}
                />
              ))}
            </Section>
          )}

          {issues.some((i) => i.kind === 'client-interface') && (
            <Section icon={<Link2 size={18} />} title="Sheet filed under another client than its interface" hint="In the client list the interface belongs to a different client.">
              {issues.filter((i): i is Extract<Issue, { kind: 'client-interface' }> => i.kind === 'client-interface').map((i) => (
                <Card key={i.key}>
                  <span className="flex-1">
                    <SheetLink d={i.doc} /> is under <b>{i.doc.client || 'no client'}</b>; the client list maps <b>{i.doc.interfaceName}</b> to <b>{i.mappedTo}</b>.
                  </span>
                  <Button variant="primary" disabled={busy === i.key} onClick={() => void run(i.key, () => setClientOf([i.doc.id], i.mappedTo), `Moved to ${i.mappedTo}.`)}>Move to {i.mappedTo}</Button>
                  <Button onClick={() => ignore(i.key)}>It is right</Button>
                </Card>
              ))}
            </Section>
          )}

          {issues.some((i) => i.kind === 'interface-clients') && (
            <Section icon={<Link2 size={18} />} title="Same interface under different clients" hint="Pick the client the interface belongs to: its sheets are moved there.">
              {issues.filter((i): i is Extract<Issue, { kind: 'interface-clients' }> => i.kind === 'interface-clients').map((i) => (
                <InterfaceClients key={i.key} issue={i} busy={busy === i.key}
                  onKeep={(to) => void run(i.key, () => setClientOf(i.docs.map((d) => d.id), to), `${i.interfaceName} is now under ${to}.`)}
                  onIgnore={() => ignore(i.key)}
                />
              ))}
            </Section>
          )}

          {issues.some((i) => i.kind === 'client-mention') && (
            <Section icon={<Building2 size={18} />} title="Interface name points to another client" hint="The interface name has another client's name in it, and not the client the sheet is under.">
              {issues.filter((i): i is Extract<Issue, { kind: 'client-mention' }> => i.kind === 'client-mention').map((i) => (
                <Card key={i.key}>
                  <span className="flex-1"><SheetLink d={i.doc} /> is under <b>{i.doc.client}</b>, but its name says <b>{i.mentioned}</b>.</span>
                  <Button variant="primary" disabled={busy === i.key} onClick={() => void run(i.key, () => setClientOf([i.doc.id], i.mentioned), `Moved to ${i.mentioned}.`)}>Move to {i.mentioned}</Button>
                  <Button onClick={() => ignore(i.key)}>It is right</Button>
                </Card>
              ))}
            </Section>
          )}

          {issues.some((i) => i.kind === 'client-unlisted') && (
            <Section icon={<Building2 size={18} />} title="Client not in the client list" hint="Add it to the client list, or move its sheets to a client that is there.">
              {issues.filter((i): i is Extract<Issue, { kind: 'client-unlisted' }> => i.kind === 'client-unlisted').map((i) => (
                <Unlisted key={i.key} issue={i} clients={clientNames} busy={busy === i.key}
                  onAdd={() => void run(i.key, async () => {
                    if (!list) return
                    const interfaces = [...new Set(i.docs.map((d) => d.interfaceName.trim()).filter(Boolean))]
                    await saveClients({ ...list, clients: [...list.clients, { ...emptyClient(i.name), interfaces }] })
                  }, `Added ${i.name} to the client list.`)}
                  onMove={(to) => void run(i.key, () => setClientOf(i.docs.map((d) => d.id), to), `Moved ${i.docs.length} sheet${i.docs.length === 1 ? '' : 's'} to ${to}.`)}
                  onIgnore={() => ignore(i.key)}
                />
              ))}
            </Section>
          )}

          {issues.some((i) => i.kind === 'no-client') && (
            <Section icon={<UserX size={18} />} title="Sheets without a client" hint="Choose the client each sheet belongs to.">
              {issues.filter((i): i is Extract<Issue, { kind: 'no-client' }> => i.kind === 'no-client').flatMap((i) => i.docs).map((d) => (
                <PickClient key={d.id} label={<SheetLink d={d} />} clients={clientNames} busy={busy === d.id}
                  onPick={(to) => void run(d.id, () => setClientOf([d.id], to), `Filed under ${to}.`)}
                  onIgnore={() => ignore(`no-client:${d.id}`)}
                />
              ))}
            </Section>
          )}

          {issues.some((i) => i.kind === 'repeated-ids') && (
            <Section icon={<Hash size={18} />} title="Test case ID used twice in a sheet" hint="Renumber gives the second use the next free number of its family; the first use keeps its ID.">
              {issues.filter((i): i is Extract<Issue, { kind: 'repeated-ids' }> => i.kind === 'repeated-ids').map((i) => (
                <Card key={i.key}>
                  <span className="flex-1"><SheetLink d={i.doc} />: <span className="font-mono text-xs">{i.ids.join(', ')}</span></span>
                  <Button variant="primary" disabled={busy === i.key} onClick={() => void run(i.key, async () => {
                    const d = await getDoc(i.doc.id, { lazyImages: true })
                    if (d) await saveDoc({ ...renumberRepeated(d), updatedAt: new Date().toISOString() })
                  }, 'Renumbered.')}>Renumber</Button>
                  <Button onClick={() => ignore(i.key)}>Keep as is</Button>
                </Card>
              ))}
            </Section>
          )}
        </div>
      )}

      {resolving && (
        <ConflictDialog
          title="Two versions of the same QA sheet"
          a={resolving.a}
          b={resolving.b}
          aLabel={resolving.a.createdAt <= resolving.b.createdAt ? 'First copy' : 'Kept copy'}
          bLabel={resolving.a.createdAt <= resolving.b.createdAt ? 'Second copy' : 'Other copy'}
          busy={busy === 'merge'}
          onCancel={() => setResolving(null)}
          onResolve={async (r) => {
            const { a, b } = resolving
            await run('merge', async () => {
              if (r.kind === 'merge') { await saveDoc(r.doc); await deleteDoc(b.id) } else keepBoth(a, b)
            }, r.kind === 'merge' ? `Merged into one sheet: ${sheetFileName(r.doc)}` : 'Kept both sheets.')
            setPairs((x) => x.filter((p) => p.b.id !== b.id))
            setResolving(null)
          }}
        />
      )}
      {toast && <Toast onClose={() => setToast(null)}>{toast}</Toast>}
    </div>
    {/* The comments' pager is drawn here, fixed below the scrolling page. */}
    <div ref={setFooter} className="shrink-0 rounded-b-3xl" />
    </div>
  )
}

function TabButton({ active, onClick, icon, count, children }: { active: boolean; onClick: () => void; icon: ReactNode; count: number; children: ReactNode }) {
  return (
    <button role="tab" aria-selected={active} onClick={onClick} className={cx('-mb-px flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm', active ? 'border-primary font-medium text-primary' : 'border-transparent text-muted hover:text-ink')}>
      {icon}{children}
      {count > 0 && <span className={cx('rounded-full px-1.5 text-xs leading-5', active ? 'bg-primary text-white' : 'bg-pill text-muted')}>{count}</span>}
    </button>
  )
}

/** Comments from client reviewers (and the team), by sheet: answer them, and resolve them once the sheet is fixed. */
function CommentsTab({ comments, footer, onChange }: { comments: Comment[] | null; footer: HTMLElement | null; onChange: (c: Comment) => void }) {
  const [show, setShow] = useState<'open' | 'resolved' | 'all'>('open')
  const shown = (comments ?? []).filter((c) => show === 'all' || (show === 'open') === !c.resolved)
  const sheets = [...new Map(shown.map((c) => [c.sheetId, c])).values()]
    .map((first) => ({ first, items: shown.filter((c) => c.sheetId === first.sheetId).sort((a, b) => b.at.localeCompare(a.at)) }))
    .sort((a, b) => b.items[0]!.at.localeCompare(a.items[0]!.at))
  // Ten sheets' comments a page.
  const paged = usePaged('comments', sheets, show, { sizes: [10, 25], initialSize: 10 })
  if (!comments) return <div className="mt-6"><SkeletonRows rows={3} /></div>
  return (
    <div className="mt-4">
      <div className="flex gap-1.5">
        {(['open', 'resolved', 'all'] as const).map((k) => (
          <button key={k} onClick={() => setShow(k)} className={cx('rounded-full border px-3 py-1 text-sm', show === k ? 'border-transparent bg-primary-soft font-medium' : 'border-line text-muted hover:bg-hover')}>
            {k === 'open' ? 'Open' : k === 'resolved' ? 'Resolved' : 'All'}
          </button>
        ))}
      </div>
      {!sheets.length ? (
        <div className="mx-auto mt-16 max-w-md text-center">
          <MessageSquare size={44} className="mx-auto text-faint" strokeWidth={1.3} />
          <p className="mt-3 text-muted">{show === 'open' ? 'No open review comments.' : 'No comments here.'} Client reviewers are added on the Users page (role: Client reviewer).</p>
        </div>
      ) : (
        <>
        <div ref={paged.anchor} key={paged.pageKey} className="qa-fade mt-4 space-y-6">
          {paged.rows.map(({ first, items }) => (
            <section key={first.sheetId}>
              <div className="flex items-center gap-2">
                <h2 className="truncate font-medium">{first.sheetName}</h2>
                <span className="text-sm text-muted">· {first.client}</span>
                <Button className="ml-auto" icon={<ExternalLink size={15} />} onClick={() => go({ page: 'qa', id: first.sheetId })}>Open sheet</Button>
              </div>
              <div className="mt-2 space-y-2">
                {items.map((c) => <CommentThread key={c.id} c={c} canResolve onChange={onChange} />)}
              </div>
            </section>
          ))}
        </div>
        {footer && createPortal(<Pager {...paged.pager} noun={['sheet with comments', 'sheets with comments']} footer className="rounded-b-3xl px-8" />, footer)}
        </>
      )}
    </div>
  )
}

function Section({ icon, title, hint, children }: { icon: ReactNode; title: string; hint: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="flex items-center gap-2 text-base font-medium"><span className="text-primary">{icon}</span>{title}</h2>
      <p className="mt-0.5 text-sm text-muted">{hint}</p>
      <div className="mt-3 space-y-2">{children}</div>
    </section>
  )
}

function Card({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-white px-4 py-3 text-sm">{children}</div>
}

function SheetLink({ d }: { d: QaDoc }) {
  return <button className="font-medium text-primary hover:underline" onClick={() => go({ page: 'qa', id: d.id })}>{sheetFileName(d)}</button>
}

function ClientNames({ issue, busy, onKeep, onIgnore }: { issue: Extract<Issue, { kind: 'client-names' }>; busy: boolean; onKeep: (name: string) => void; onIgnore: () => void }) {
  const [keep, setKeep] = useState(issue.suggested)
  return (
    <Card>
      <div className="flex flex-1 flex-wrap gap-2">
        {issue.names.map((n) => (
          <label key={n.name} className={cx('flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5', keep === n.name ? 'border-primary bg-primary-soft' : 'border-line hover:bg-hover')}>
            <input type="radio" className="accent-[#1a73e8]" checked={keep === n.name} onChange={() => setKeep(n.name)} />
            <b>{n.name}</b>
            <span className="text-xs text-muted">{n.listed ? 'in client list' : 'not in client list'} · {n.sheets} sheet{n.sheets === 1 ? '' : 's'}</span>
          </label>
        ))}
      </div>
      <Button variant="primary" disabled={busy} onClick={() => onKeep(keep)}>{busy ? 'Moving…' : `Keep “${keep}”`}</Button>
      <Button onClick={onIgnore}>Different clients</Button>
    </Card>
  )
}

function InterfaceClients({ issue, busy, onKeep, onIgnore }: { issue: Extract<Issue, { kind: 'interface-clients' }>; busy: boolean; onKeep: (to: string) => void; onIgnore: () => void }) {
  const [keep, setKeep] = useState(issue.clients[0]!)
  return (
    <Card>
      <div className="flex-1">
        <div className="font-medium">{issue.interfaceName}</div>
        <div className="mt-2 flex flex-wrap gap-2">
          {issue.clients.map((c) => {
            const docs = issue.docs.filter((d) => d.client.trim().toLowerCase() === c.toLowerCase())
            return (
              <label key={c} title={docs.map(sheetFileName).join('\n')} className={cx('flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5', keep === c ? 'border-primary bg-primary-soft' : 'border-line hover:bg-hover')}>
                <input type="radio" className="accent-[#1a73e8]" checked={keep === c} onChange={() => setKeep(c)} />
                <b>{c || 'no client'}</b>
                <span className="text-xs text-muted">{docs.length} sheet{docs.length === 1 ? '' : 's'}{docs[0]?.ticketNo ? ` · #${docs.map((d) => d.ticketNo.replace(/^#/, '')).join(', #')}` : ''}</span>
              </label>
            )
          })}
        </div>
      </div>
      <Button variant="primary" disabled={busy || !keep} onClick={() => onKeep(keep)}>{busy ? 'Moving…' : `All under “${keep}”`}</Button>
      <Button onClick={onIgnore}>Both are right</Button>
    </Card>
  )
}

function Unlisted({ issue, clients, busy, onAdd, onMove, onIgnore }: { issue: Extract<Issue, { kind: 'client-unlisted' }>; clients: string[]; busy: boolean; onAdd: () => void; onMove: (to: string) => void; onIgnore: () => void }) {
  const [to, setTo] = useState('')
  return (
    <Card>
      <span className="flex-1"><b>{issue.name}</b> <span className="text-muted">— {issue.docs.length} sheet{issue.docs.length === 1 ? '' : 's'}: {issue.docs.slice(0, 3).map(sheetFileName).join(', ')}{issue.docs.length > 3 ? '…' : ''}</span></span>
      <Button variant="primary" disabled={busy} onClick={onAdd}>Add to client list</Button>
      <select className={cx(inputCls, 'h-9 w-48')} value={to} onChange={(e) => setTo(e.target.value)} aria-label={`Move ${issue.name} sheets to`}>
        <option value="">Move sheets to…</option>
        {clients.map((c) => <option key={c}>{c}</option>)}
      </select>
      <Button variant="outline" disabled={busy || !to} onClick={() => onMove(to)}>Move</Button>
      <Button onClick={onIgnore}>Ignore</Button>
    </Card>
  )
}

function PickClient({ label, clients, busy, onPick, onIgnore }: { label: ReactNode; clients: string[]; busy: boolean; onPick: (to: string) => void; onIgnore: () => void }) {
  const [to, setTo] = useState('')
  return (
    <Card>
      <span className="flex-1">{label}</span>
      <select className={cx(inputCls, 'h-9 w-48')} value={to} onChange={(e) => setTo(e.target.value)} aria-label="Client">
        <option value="">Choose client…</option>
        {clients.map((c) => <option key={c}>{c}</option>)}
      </select>
      <Button variant="primary" disabled={busy || !to} onClick={() => onPick(to)}>Save</Button>
      <Button onClick={onIgnore}>Ignore</Button>
    </Card>
  )
}
