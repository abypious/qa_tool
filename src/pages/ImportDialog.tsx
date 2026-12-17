import { myName } from '../lib/auth.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, FileSpreadsheet, Link2, Upload } from 'lucide-react'
import { go } from '../App.tsx'
import { Button, Dialog, Field, inputCls, cx, OwnerSelect } from '../components/ui.tsx'
import { FLOWS } from '../lib/detect.ts'
import { applyLinks, importQaWorkbook, type ImportedSheet } from '../lib/importXlsx.ts'
import { readImage } from '../lib/images.ts'
import { presetById } from '../lib/library.ts'
import { loadClients, type Client } from '../lib/clients.ts'
import { snapClient } from '../lib/issues.ts'
import { ClientHint } from '../components/ClientHint.tsx'
import { getDoc, listDocs, saveDoc } from '../lib/store.ts'
import { identical, sameQa } from '../lib/dupes.ts'
import { ConflictDialog } from '../components/ConflictDialog.tsx'
import { showNotice } from '../lib/notice.ts'
import { sheetFileName, today, uid, type Evidence, type QaDoc } from '../lib/types.ts'
import { normalizeName } from './NewQaDialog.tsx'

/** Upload an existing QA sheet (.xlsx) and continue from it: everything is kept, change only what differs. */
export function ImportDialog({ onClose, initialFile }: { onClose: () => void; initialFile?: File }) {
  const [sheet, setSheet] = useState<ImportedSheet>()
  const [fileName, setFileName] = useState('')
  const [ticketNo, setTicketNo] = useState('')
  const [client, setClient] = useState('')
  const [owner, setOwner] = useState(myName)
  const [name, setName] = useState('')
  const [flow, setFlow] = useState('')
  const [keepResults, setKeepResults] = useState(true)
  const [conflict, setConflict] = useState<{ existing: QaDoc; incoming: QaDoc } | null>(null)
  /** Google Sheet tab link (gid) → screenshot sheet key, '' = keep it as a link. */
  const [choice, setChoice] = useState<Record<string, string>>({})
  const result = useMemo(() => (sheet ? applyLinks(sheet, choice) : undefined), [sheet, choice])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [over, setOver] = useState(false)
  const [known, setKnown] = useState<string[]>([])
  const [clientList, setClientList] = useState<Client[]>([])
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => { loadClients().then((l) => { setClientList(l.clients); setKnown(l.clients.map((c) => c.name).sort((a, b) => a.localeCompare(b))) }, () => undefined) }, [])
  useEffect(() => { if (initialFile) void read(initialFile) }, [initialFile]) // eslint-disable-line react-hooks/exhaustive-deps

  const read = async (file: File) => {
    setError(undefined)
    if (!/\.xlsx$/i.test(file.name)) return setError('Choose an .xlsx file. For a Google Sheet: File → Download → Microsoft Excel (.xlsx).')
    setBusy(true)
    try {
      const s = await importQaWorkbook(await file.arrayBuffer(), file.name)
      setSheet(s)
      setChoice(Object.fromEntries(s.links.map((l) => [l.gid, l.sheet])))
      setFileName(file.name)
      setTicketNo(s.ticketNo)
      setClient(s.client)
      setName(s.interfaceName)
      setFlow(s.flow)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const create = async () => {
    if (!sheet || !result) return
    setBusy(true)
    setError(undefined)
    try {
      const steps = structuredClone(result.steps)
      if (!keepResults) {
        // Start the results again; the token step keeps its standard (always passing) results.
        for (const s of steps) {
          if (s.presetId === 'bizom-token') continue
          for (const c of s.cases) Object.assign(c, { actual: '', status: '', evidence: [] })
        }
      }
      const usedIds = new Set(steps.flatMap((s) => s.cases.flatMap((c) => c.evidence)))
      const evidence: Evidence[] = []
      for (const ev of result.evidence) {
        if (!usedIds.has(ev.id)) continue
        if (ev.width <= 1600) { evidence.push(ev); continue }
        // Very wide screenshots are shrunk like pasted ones, so the workbook stays small.
        const small = await readImage(await (await fetch(ev.dataUrl)).blob(), ev.name)
        evidence.push({ ...small, id: ev.id })
      }
      const now = new Date().toISOString()
      const doc: QaDoc = {
        // "JK cement" from the sheet is filed under the client list's "JK Cements".
        id: uid(), ticketNo: ticketNo.trim(), client: snapClient(client, clientList), interfaceName: normalizeName(name).name, flow, owner,
        date: today(), ticketNotes: '', steps, evidence, createdAt: now, updatedAt: now,
      }
      // Already in the tool? Identical → just open it; different → let the user resolve it.
      const twins = (await listDocs()).filter((d) => sameQa(d, doc)).sort((x, y) => y.updatedAt.localeCompare(x.updatedAt))
      for (const t of twins) {
        const full = await getDoc(t.id)
        if (full && identical(full, doc)) {
          showNotice(`This sheet was already uploaded — opened the existing ${sheetFileName(full)} instead of adding a copy.`)
          go({ page: 'qa', id: full.id })
          return
        }
      }
      const existing = twins[0] && (await getDoc(twins[0].id))
      if (existing) {
        setConflict({ existing, incoming: doc })
        setBusy(false)
        return
      }
      await saveDoc(doc)
      go({ page: 'qa', id: doc.id })
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  const cases = sheet?.steps.reduce((n, s) => n + s.cases.length, 0) ?? 0
  const thumb = (key: string) => sheet?.allEvidence.find((e) => e.id === sheet.sheets.find((x) => x.key === key)?.ids[0])
  if (conflict) {
    return (
      <ConflictDialog
        title="This QA sheet is already in the tool, with differences"
        a={conflict.existing}
        b={conflict.incoming}
        aLabel="Existing"
        bLabel="Uploaded"
        busy={busy}
        onCancel={() => setConflict(null)}
        onResolve={async (r) => {
          setBusy(true)
          try {
            const doc = r.kind === 'merge' ? r.doc : conflict.incoming
            await saveDoc(doc)
            if (r.kind === 'merge') showNotice('Merged the uploaded sheet into the existing one.')
            go({ page: 'qa', id: doc.id })
          } catch (e) {
            setError((e as Error).message)
            setConflict(null)
            setBusy(false)
          }
        }}
      />
    )
  }

  return (
    <Dialog
      title="Upload an existing QA sheet"
      onClose={onClose}
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!sheet || !name.trim() || busy} onClick={create} icon={<ArrowRight size={18} />}>{busy && sheet ? 'Opening…' : 'Open for editing'}</Button>
      </>}
    >
      <div className="space-y-4">
        <div
          tabIndex={0}
          onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) void read(f) }}
          onClick={() => fileRef.current?.click()}
          onKeyDown={(e) => e.key === 'Enter' && fileRef.current?.click()}
          className={cx('flex cursor-pointer items-center gap-3 rounded-2xl border-2 border-dashed p-4 text-sm focus:border-primary focus:outline-none', over ? 'border-primary bg-primary-soft/40' : 'border-line hover:bg-hover')}
        >
          {sheet ? <FileSpreadsheet size={28} className="shrink-0 text-[#188038]" /> : <Upload size={28} className="shrink-0 text-primary" />}
          <div className="min-w-0">
            {busy && !sheet ? 'Reading…' : sheet ? <><div className="truncate font-medium">{fileName}</div><div className="text-muted">{sheet.steps.length} steps · {cases} test cases · {result?.evidence.length ?? 0} screenshots — click to choose another file</div></> : (
              <><div className="font-medium">Drop the .xlsx here, or click to choose</div><div className="text-muted">A Google Sheet: File → Download → Microsoft Excel (.xlsx)</div></>
            )}
          </div>
          <input ref={fileRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); e.target.value = '' }} />
        </div>

        {sheet && (
          <>
            <p className="text-sm text-muted">Everything from the sheet is kept. Change what is different for this QA; the rest can be edited in the sheet next.</p>
            <div className="grid grid-cols-3 gap-3">
              <Field label="Ticket No (Redmine)"><input className={inputCls} value={ticketNo} onChange={(e) => setTicketNo(e.target.value)} inputMode="numeric" /></Field>
              <Field label="Client">
                <input className={inputCls} value={client} onChange={(e) => setClient(e.target.value)} list="import-clients" />
                <datalist id="import-clients">{known.map((c) => <option key={c} value={c} />)}</datalist>
              </Field>
              <Field label="Owner"><OwnerSelect value={owner} onChange={setOwner} /></Field>
            </div>
            <ClientHint client={client} interfaceName={normalizeName(name).name} clients={clientList} onUse={setClient} />
            <div className="grid grid-cols-[minmax(0,1fr)_11rem] gap-3">
              <Field label="Interface name" hint={`Saved as STCD_${normalizeName(name).name || '…'}_${today()}`}><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} /></Field>
              <Field label="Flow">
                <select className={cx(inputCls, 'w-full min-w-0 px-2')} value={flow} onChange={(e) => setFlow(e.target.value)}>
                  {!FLOWS.includes(flow) && <option value={flow}>{flow || 'Choose…'}</option>}
                  {FLOWS.map((f) => <option key={f}>{f}</option>)}
                </select>
              </Field>
            </div>

            <div className="rounded-2xl bg-canvas p-4">
              <div className="mb-2 text-xs font-medium text-muted">Steps found</div>
              <div className="flex flex-wrap items-center gap-1.5">
                {sheet.steps.map((s, i) => (
                  <span key={s.id} className="flex items-center gap-1.5">
                    {i > 0 && <ArrowRight size={14} className="text-faint" />}
                    <span className="rounded-lg border border-line bg-white px-2.5 py-1 text-xs" title={presetById(s.presetId)?.name}>{s.title} <span className="text-faint">· {s.cases.length}</span></span>
                  </span>
                ))}
              </div>
            </div>

            <label className="flex items-start gap-2.5 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--color-primary)]" checked={keepResults} onChange={(e) => setKeepResults(e.target.checked)} />
              <span>
                Keep the results (actual output, status and screenshots)
                <span className="block text-xs text-muted">Turn off to reuse the test cases for a new interface and fill the results again. The token step keeps its standard results.</span>
              </span>
            </label>

            {sheet.links.length > 0 && (
              <div className="rounded-2xl border border-line p-4">
                <div className="mb-1 flex items-center gap-2 text-sm font-medium"><Link2 size={16} className="text-primary" /> Links to sheet tabs</div>
                <p className="mb-3 text-xs text-muted">The actual output links to tabs of the Google Sheet. Each one becomes that tab's screenshots on the test case. Check the ones marked “guess”.</p>
                <div className="space-y-2">
                  {sheet.links.map((l) => {
                    const img = choice[l.gid] ? thumb(choice[l.gid]!) : undefined
                    return (
                      <div key={l.gid} className="flex items-center gap-3 text-sm">
                        <div className="h-10 w-16 shrink-0 overflow-hidden rounded border border-line bg-canvas">{img && <img src={img.dataUrl} alt="" className="h-full w-full object-cover object-top" />}</div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate">{l.tcIds.join(', ')}</div>
                          <div className="text-xs text-faint">gid={l.gid}{l.how === 'named' && choice[l.gid] === l.sheet ? ' · from the link text' : ''}</div>
                        </div>
                        {l.how === 'guessed' && choice[l.gid] === l.sheet && <span className="rounded-full bg-part-soft px-2 py-0.5 text-xs text-part">guess</span>}
                        <select className="h-9 w-56 rounded-lg border border-line bg-white px-2 text-sm" value={choice[l.gid] ?? ''} onChange={(e) => setChoice((c) => ({ ...c, [l.gid]: e.target.value }))}>
                          <option value="">Not a screenshot — keep the link</option>
                          {sheet.sheets.filter((x) => x.ids.length).map((x) => <option key={x.key} value={x.key}>{x.name} ({x.ids.length} screenshot{x.ids.length === 1 ? '' : 's'})</option>)}
                        </select>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {result && result.warnings.length > 0 && (
              <details className="rounded-xl bg-part-soft/60 p-3 text-sm">
                <summary className="flex cursor-pointer items-center gap-2 text-part"><AlertTriangle size={16} /> {result.warnings.length} thing{result.warnings.length === 1 ? '' : 's'} to check</summary>
                <ul className="mt-2 list-disc space-y-1 pl-6 text-ink">{result.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
              </details>
            )}
          </>
        )}
        {error && <p className="rounded-lg bg-fail-soft p-3 text-sm text-fail">{error}</p>}
      </div>
    </Dialog>
  )
}

