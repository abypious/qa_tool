import { myName } from '../lib/auth.ts'
import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ArrowRight, Sparkles } from 'lucide-react'
import { go } from '../App.tsx'
import { Button, Dialog, Field, inputCls, AutoText, OwnerSelect } from '../components/ui.tsx'
import { describe, detectInterface, FLOWS, presetsForFlow } from '../lib/detect.ts'
import { baseTcId, presetById, stepFromPreset, tagApiCases, uniqueTcIds, useLibrary } from '../lib/library.ts'
import { loadClients, type Client } from '../lib/clients.ts'
import { ClientHint } from '../components/ClientHint.tsx'
import { snapClient } from '../lib/issues.ts'
import { saveDoc } from '../lib/store.ts'
import { sheetFileName, today, uid, type QaDoc, type Step } from '../lib/types.ts'
import { dupKey } from '../lib/dupes.ts'

/** Accepts a pasted file name too: "STCD_X_To_Y_Dev_11-12-2026.xlsx" → "X_To_Y_Dev" (+ its date). */
export function normalizeName(raw: string): { name: string; date?: string } {
  let name = raw.trim().replace(/\.xlsx?$/i, '').replace(/^STCD_/i, '').replace(/\(\d+\)$/, '')
  const m = name.match(/_(\d{2}-\d{2}-\d{4})$/)
  if (m) name = name.slice(0, -m[0].length)
  return { name, date: m?.[1] }
}

export function NewQaDialog({ clients, existing = [], onClose }: { clients: string[]; existing?: QaDoc[]; onClose: () => void }) {
  useLibrary() // suggested steps only use entries that are in the library
  const [ticketNo, setTicketNo] = useState('')
  const [client, setClient] = useState('')
  const [owner, setOwner] = useState(myName)
  const [rawName, setRawName] = useState('')
  const [flowOverride, setFlowOverride] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [known, setKnown] = useState<string[]>(clients)
  const [clientList, setClientList] = useState<Client[]>([])
  useEffect(() => {
    loadClients().then((l) => (setClientList(l.clients), setKnown([...new Set([...l.clients.filter((c) => c.status !== 'Stopped').map((c) => c.name), ...clients])].sort((a, b) => a.localeCompare(b)))), () => undefined)
  }, [clients])

  const { name, date } = normalizeName(rawName)
  const det = useMemo(() => detectInterface(name), [name])
  const flow = flowOverride || det.flow
  const presets = flowOverride && flowOverride !== det.flow ? presetsForFlow(flowOverride) : det.ok ? det.presets : flow ? presetsForFlow(flow) : []

  const create = async () => {
    setBusy(true)
    setError(undefined)
    try {
      const steps = presets.map((id) => {
        const s = stepFromPreset(id)
        if (det.reportId) {
          s.apiUsed = s.apiUsed.replace('<REPORT_ID>', det.reportId)
          for (const c of s.cases) if (baseTcId(c.tcId) === 'TC_API_011') c.expected = `Correct report id (${det.reportId}) is configured in the API`
        }
        return tagApiCases(s)
      }).reduce<Step[]>((done, s) => [...done, uniqueTcIds(s, done.flatMap((x) => x.cases.map((c) => c.tcId)))], []) // no number twice
      const now = new Date().toISOString()
      const doc: QaDoc = { id: uid(), ticketNo: ticketNo.trim(), client: snapClient(client, clientList), interfaceName: name, flow, owner, date: date ?? today(), ticketNotes: notes, steps, evidence: [], createdAt: now, updatedAt: now }
      await saveDoc(doc)
      go({ page: 'qa', id: doc.id })
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  const twin = name ? existing.find((d) => dupKey(d) === dupKey({ interfaceName: name }) && (!ticketNo.trim() || !d.ticketNo || d.ticketNo === ticketNo.trim())) : undefined
  const ready = name && flow && presets.length > 0
  return (
    <Dialog
      title="New QA sheet"
      onClose={onClose}
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!ready || busy} onClick={create} icon={<ArrowRight size={18} />}>Create</Button>
      </>}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <Field label="Ticket No (Redmine)">
            <input autoFocus className={inputCls} value={ticketNo} onChange={(e) => setTicketNo(e.target.value)} placeholder="86326" inputMode="numeric" />
          </Field>
          <Field label="Client">
            <input className={inputCls} value={client} onChange={(e) => setClient(e.target.value)} placeholder="UTCL_Ultra Tech" list="known-clients" />
            <datalist id="known-clients">{known.map((c) => <option key={c} value={c} />)}</datalist>
          </Field>
          <Field label="Owner"><OwnerSelect value={owner} onChange={setOwner} /></Field>
        </div>
        <ClientHint client={client} interfaceName={name} clients={clientList} onUse={setClient} />
        <Field label="Interface name" hint="You can paste the full file name too (STCD_…_Dev_11-12-2026.xlsx).">
          <input className={inputCls} value={rawName} onChange={(e) => setRawName(e.target.value)} placeholder="Calls_Report_19833_To_UltraTech_DataLake_File_Dev" />
        </Field>

        {twin && (
          <div className="flex items-center gap-3 rounded-2xl bg-part-soft/70 p-3 text-sm">
            <AlertTriangle size={18} className="shrink-0 text-part" />
            <span className="flex-1">A QA sheet for this interface already exists: <b>{sheetFileName(twin)}</b></span>
            <Button variant="primary" onClick={() => go({ page: 'qa', id: twin.id })}>Open it</Button>
          </div>
        )}
        {name && (
          <div className="rounded-2xl bg-canvas p-4">
            {det.ok ? (
              <div className="flex items-start gap-2 text-sm">
                <Sparkles size={18} className="mt-0.5 shrink-0 text-primary" />
                <div>
                  <b>{det.flow}</b> · {describe(det)}
                </div>
              </div>
            ) : null}
            {det.notes.map((n) => (
              <div key={n} className="mt-1 flex items-start gap-2 text-sm text-part">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" /> {n}
              </div>
            ))}
            <div className="mt-3 flex items-center gap-2">
              <span className="text-xs font-medium text-muted">Flow</span>
              <select className="h-8 rounded-lg border border-line bg-white px-2 text-sm" value={flow} onChange={(e) => setFlowOverride(e.target.value)}>
                {!flow && <option value="">Choose…</option>}
                {FLOWS.map((f) => <option key={f}>{f}</option>)}
              </select>
            </div>
            {presets.length > 0 && (
              <div className="mt-3">
                <div className="mb-1.5 text-xs font-medium text-muted">Steps that will be added (you can change them next)</div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {presets.map((id, i) => (
                    <span key={id + i} className="flex items-center gap-1.5">
                      {i > 0 && <ArrowRight size={14} className="text-faint" />}
                      <span className="rounded-lg border border-line bg-white px-2.5 py-1 text-xs">{presetById(id)?.name}</span>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <Field label="Ticket details (optional)" hint="Paste the Redmine description / comments. Requirements here can be added as Business Rule test cases.">
          <AutoText value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. If the Doc No field is blank in the file, those records should not be considered." className="min-h-20" />
        </Field>
        {error && <p className="rounded-lg bg-fail-soft p-3 text-sm text-fail">{error}</p>}
      </div>
    </Dialog>
  )
}
