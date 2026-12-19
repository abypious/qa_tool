import type { Client } from './clients.ts'
import { uniqueTcIds } from './library.ts'
import type { QaDoc } from './types.ts'
import { dupKey } from './dupes.ts'

/**
 * Things in the tool that need a person to decide: the same client under two names (QK Tile /
 * QK Tiles), sheets under a client that is not in the client list, sheets whose interface is mapped
 * to another client, sheets without a client, and test case IDs used twice in a sheet.
 * Duplicate sheets are found separately (dupes.ts), because telling copies apart may need the screenshots.
 */

const NOISE = new Set(['ltd', 'limited', 'pvt', 'private', 'inc', 'llp', 'the', 'co', 'company', 'corp', 'corporation'])

/** A client name reduced to what tells it apart: "QK Tiles Ltd." and "qk_tile" → "qktile". */
export function clientKey(name: string): string {
  return name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !NOISE.has(w))
    .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)).join('')
}

function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[b.length]!
}

/** Same client written differently (case, spaces, Ltd, a plural s). */
export const sameClient = (a: string, b: string) => !!clientKey(a) && clientKey(a) === clientKey(b)

/** Probably the same client: one small typo, or one name inside the other ("STCR_StoneCrest" / "StoneCrest"). */
export function similarClient(a: string, b: string): boolean {
  const x = clientKey(a), y = clientKey(b)
  if (!x || !y) return false
  if (x === y) return true
  const [s, l] = x.length <= y.length ? [x, y] : [y, x]
  if (s.length >= 5 && l.includes(s)) return true
  return s.length >= 6 && distance(x, y) <= (s.length >= 10 ? 2 : 1)
}

export interface ClientSuggestion {
  /** The name to use: the client list's spelling, or the typed name when nothing better is known. */
  name: string
  /** Why `name` differs from what was typed. */
  why: '' | 'spelling' | 'interface'
  /** Listed clients that look like the typed name but were not changed automatically. */
  similar: string[]
}

/**
 * The client a sheet should be filed under. The interface mapped to a client in the client list wins;
 * then the client list's spelling of the same name; anything only similar is suggested, not applied.
 */
export function suggestClient(typed: string, interfaceName: string, clients: Client[]): ClientSuggestion {
  const t = typed.trim()
  const iface = interfaceName.trim().toLowerCase()
  const byIface = iface ? clients.filter((c) => c.interfaces.some((i) => i.trim().toLowerCase() === iface)) : []
  if (byIface.length === 1 && byIface[0]!.name !== t) return { name: byIface[0]!.name, why: 'interface', similar: [] }
  if (!t) return { name: '', why: '', similar: [] }
  if (clients.some((c) => c.name === t)) return { name: t, why: '', similar: [] }
  const same = clients.find((c) => sameClient(c.name, t))
  if (same) return { name: same.name, why: 'spelling', similar: [] }
  return { name: t, why: '', similar: clients.filter((c) => similarClient(c.name, t)).map((c) => c.name) }
}

/** The client list's spelling of the same client name (case, spaces, Ltd, a plural s), else the name as typed. */
export function snapClient(typed: string, clients: Client[]): string {
  const s = suggestClient(typed, '', clients)
  return s.why === 'spelling' ? s.name : typed.trim()
}

export type Issue =
  | { kind: 'client-names'; key: string; names: { name: string; listed: boolean; sheets: number }[]; suggested: string }
  | { kind: 'client-interface'; key: string; doc: QaDoc; mappedTo: string }
  | { kind: 'interface-clients'; key: string; interfaceName: string; docs: QaDoc[]; clients: string[] }
  | { kind: 'client-mention'; key: string; doc: QaDoc; mentioned: string }
  | { kind: 'client-unlisted'; key: string; name: string; docs: QaDoc[] }
  | { kind: 'no-client'; key: string; docs: QaDoc[] }
  | { kind: 'repeated-ids'; key: string; doc: QaDoc; ids: string[] }

/** Clients of the list named in an interface name ("PrimaryPriceMaster_Sunvale_API…" → Sunvale). */
export function clientsNamedIn(interfaceName: string, clients: Client[]): string[] {
  const words = interfaceName.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  const runs = new Set<string>()
  for (let i = 0; i < words.length; i++) for (let n = 1; n <= 3 && i + n <= words.length; n++) runs.add(clientKey(words.slice(i, i + n).join(' ')))
  return clients.filter((c) => { const k = clientKey(c.name); return k.length >= 4 && !GENERIC.has(k) && runs.has(k) }).map((c) => c.name)
}

/**
 * Words of interface names that are never a client, even when a client happens to be called that
 * (a client may be called "API Hub"; "API" in every interface name must not point to it).
 */
const GENERIC = new Set(('api bizom file report sftp ftp csv db database table dev prod qa uat staging test sit to from get post put master data datalake '
  + 'order status primary secondary price stock inventory inventorie invoice customer product sale scheme outlet retailer distributor attendance call '
  + 'statement pipeline sync detail list update create delete vtwo vone new old json xml sap zoho').split(' '))
const tokens = (name: string) => name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
const meaningful = (w: string) => w.length >= 3 && !/^\d+$/.test(w) && !GENERIC.has(clientKey(w))
/** Short forms of a client name: "QK Tiles" → qkt, qt; "Velo Cycle" → vc (only 3+ letters count). */
function shortForms(name: string): string[] {
  const w = tokens(name).filter((x) => !NOISE.has(x))
  if (w.length < 2) return []
  return [w.map((x) => x[0]).join(''), w[0] + w.slice(1).map((x) => x[0]).join('')].filter((x) => x.length >= 3)
}

export interface ClientGuess {
  /** Best guess ('' = none). */
  name: string
  /** list: the client list maps this interface; sheet: an earlier sheet of it; name: named in the interface name. */
  why: '' | 'list' | 'sheet' | 'name'
  /** Other clients the name could also mean. */
  others: string[]
}

/**
 * The client of an interface, from its name: the client list's interface mapping first, then the client
 * of an earlier sheet of the same interface, then a client named in it ("…_Sunvale_API…" → Sunvale;
 * a client's first word also counts, "Pelco" for Pelco Paints). Stopped clients come last.
 */
export function clientFromName(interfaceName: string, clients: Client[], docs: Pick<QaDoc, 'interfaceName' | 'client'>[] = []): ClientGuess {
  const iface = interfaceName.trim()
  if (!iface) return { name: '', why: '', others: [] }
  const mapped = clients.filter((c) => c.interfaces.some((i) => i.trim().toLowerCase() === iface.toLowerCase()))
  if (mapped.length === 1) return { name: mapped[0]!.name, why: 'list', others: [] }
  const key = dupKey({ interfaceName: iface })
  const before = new Map<string, number>()
  for (const d of docs) if (d.client.trim() && dupKey(d) === key) before.set(d.client.trim(), (before.get(d.client.trim()) ?? 0) + 1)
  if (before.size) {
    const [name] = [...before].sort((a, b) => b[1] - a[1])[0]!
    return { name: clients.find((c) => sameClient(c.name, name))?.name ?? name, why: 'sheet', others: [...before.keys()].filter((n) => n !== name) }
  }
  const stopped = (n: string) => clients.find((c) => c.name === n)?.status === 'Stopped'
  // Ranked: 0 named in it, 0.5 its first word, 1 a word earlier sheets used only for this client, 2 a short form (QKT),
  // 3 a word earlier sheets used for a few clients (offered, never picked on its own).
  const rank = new Map<string, number>()
  const put = (n: string, r: number) => { if (!rank.has(n) || rank.get(n)! > r) rank.set(n, r) }
  for (const n of clientsNamedIn(iface, clients)) put(n, 0)
  for (const c of clients) if (!GENERIC.has(clientKey(c.name)) && !GENERIC.has(clientKey(c.name.split(/[^A-Za-z0-9]+/)[0] ?? '')) && mentions(iface, c.name)) put(c.name, 0.5)
  const words = tokens(iface).filter(meaningful)
  const learned = new Map<string, Set<string>>()
  for (const d of docs) {
    const owner = d.client.trim()
    if (!owner) continue
    const listed = clients.find((c) => sameClient(c.name, owner))?.name ?? owner
    for (const w of tokens(d.interfaceName).filter(meaningful)) learned.set(w, (learned.get(w) ?? new Set()).add(listed))
  }
  for (const w of words) { const who = [...(learned.get(w) ?? [])]; if (who.length === 1) put(who[0]!, 1); else if (who.length <= 3) for (const n of who) put(n, 3) }
  for (const c of clients) if (shortForms(c.name).some((f) => words.includes(f))) put(c.name, 2)
  if (!rank.size) return { name: '', why: '', others: [] }
  const order = [...rank].sort((a, b) => a[1] - b[1] || Number(stopped(a[0])) - Number(stopped(b[0])) || clientKey(b[0]).length - clientKey(a[0]).length).map(([n]) => n)
  if (rank.get(order[0]!)! >= 3) return { name: '', why: '', others: order }
  return { name: order[0]!, why: 'name', others: order.slice(1) }
}

/** The interface name mentions this client: its whole name, or its first word ("Pelco" for Pelco Paints). */
function mentions(interfaceName: string, client: string): boolean {
  const words = interfaceName.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  const key = clientKey(client)
  const first = clientKey(client.split(/[^A-Za-z0-9]+/).filter(Boolean)[0] ?? '')
  const flat = words.join('')
  return (!!key && flat.includes(key)) || (first.length >= 4 && words.some((w) => clientKey(w) === first))
}

/** Test case IDs used more than once in a sheet. */
export function repeatedIds(d: QaDoc): string[] {
  const seen = new Map<string, number>()
  for (const s of d.steps) for (const c of s.cases) {
    const id = c.tcId.trim().toUpperCase()
    if (id) seen.set(id, (seen.get(id) ?? 0) + 1)
  }
  return [...seen].filter(([, n]) => n > 1).map(([id]) => id)
}

/**
 * Gives every repeated test case ID the next free number of its family; the first use keeps its ID.
 * Numbers used anywhere in the sheet are skipped, so a renumbered case never takes a later case's ID.
 */
export function renumberRepeated(d: QaDoc): QaDoc {
  const all = d.steps.flatMap((s) => s.cases.map((c) => c.tcId))
  const seen = new Set<string>()
  const steps = d.steps.map((s) => {
    const cases = s.cases.map((c) => {
      const id = c.tcId.trim().toUpperCase()
      if (!id || !seen.has(id)) { if (id) seen.add(id); return c }
      const next = uniqueTcIds({ ...s, cases: [c] }, all).cases[0]!
      seen.add(next.tcId.toUpperCase())
      all.push(next.tcId)
      return next
    })
    return cases.some((c, i) => c !== s.cases[i]) ? { ...s, cases } : s
  })
  return { ...d, steps }
}

export function findIssues(docs: QaDoc[], clients: Client[], ignored: Set<string> = new Set()): Issue[] {
  const out: Issue[] = []
  const lower = (s: string) => s.trim().toLowerCase()

  // Every spelling in use, in the client list or on a sheet, grouped when they look like one client.
  const names = new Map<string, { name: string; listed: boolean; sheets: number }>()
  for (const c of clients) if (c.name.trim()) names.set(lower(c.name), { name: c.name.trim(), listed: true, sheets: 0 })
  for (const d of docs) {
    if (!d.client.trim()) continue
    const n = names.get(lower(d.client)) ?? { name: d.client.trim(), listed: false, sheets: 0 }
    n.sheets++
    names.set(lower(d.client), n)
  }
  const all = [...names.values()]
  const exact = new Set(all.filter((n) => !n.listed && all.some((m) => m.listed && sameClient(m.name, n.name))).map((n) => n.name))
  const groupOf = all.map((_, i) => i)
  const root = (i: number): number => (groupOf[i] === i ? i : (groupOf[i] = root(groupOf[i]!)))
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
    // Two entries of the client list are separate on purpose (ZQPL GT / ZQPL MT) unless only the spelling differs.
    // A sheet spelling that matches a listed client exactly ("Aquavix SF" → AQUAVIX_SF) is not tied to look-alikes.
    const a = all[i]!, b = all[j]!
    const strict = (a.listed && b.listed) || exact.has(a.name) || exact.has(b.name)
    if (strict ? sameClient(a.name, b.name) : similarClient(a.name, b.name)) groupOf[root(j)] = root(i)
  }
  const groups = new Map<number, typeof all>()
  all.forEach((n, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), n]))
  const grouped = new Set<string>()
  for (const g of groups.values()) {
    if (g.length < 2) continue
    const key = `client-names:${g.map((n) => lower(n.name)).sort().join('|')}`
    if (ignored.has(key)) continue
    g.sort((a, b) => Number(b.listed) - Number(a.listed) || b.sheets - a.sheets || a.name.localeCompare(b.name))
    for (const n of g) grouped.add(lower(n.name))
    out.push({ kind: 'client-names', key, names: g, suggested: g[0]!.name })
  }

  // Interface mapped to a client in the client list, but the sheet is filed under another.
  for (const d of docs) {
    const iface = lower(d.interfaceName)
    const owners = clients.filter((c) => c.interfaces.some((i) => lower(i) === iface))
    if (owners.length !== 1 || lower(owners[0]!.name) === lower(d.client)) continue
    const key = `client-interface:${d.id}:${lower(owners[0]!.name)}`
    if (!ignored.has(key)) out.push({ kind: 'client-interface', key, doc: d, mappedTo: owners[0]!.name })
  }

  // The same interface filed under different clients: one of them is probably wrong.
  const byIface = new Map<string, QaDoc[]>()
  for (const d of docs) if (d.interfaceName.trim()) byIface.set(dupKey(d), [...(byIface.get(dupKey(d)) ?? []), d])
  const split = new Set<string>()
  for (const g of byIface.values()) {
    // The client the interface name mentions is offered first.
    const cs = [...new Map(g.map((d) => [lower(d.client), d.client.trim()])).values()]
      .sort((x, y) => Number(mentions(g[0]!.interfaceName, y)) - Number(mentions(g[0]!.interfaceName, x)))
    if (cs.length < 2) continue
    const key = `interface-clients:${dupKey(g[0]!)}:${cs.map(lower).sort().join('|')}`
    for (const d of g) split.add(d.id)
    if (!ignored.has(key)) out.push({ kind: 'interface-clients', key, interfaceName: g[0]!.interfaceName, docs: g, clients: cs })
  }

  // The interface name names another client of the list, and not the sheet's own client.
  for (const d of docs) {
    if (split.has(d.id) || !d.client.trim() || mentions(d.interfaceName, d.client)) continue
    if (out.some((i) => i.kind === 'client-interface' && i.doc.id === d.id)) continue
    const named = clientsNamedIn(d.interfaceName, clients).filter((n) => lower(n) !== lower(d.client))
    if (named.length !== 1) continue
    const key = `client-mention:${d.id}:${lower(named[0]!)}`
    if (!ignored.has(key)) out.push({ kind: 'client-mention', key, doc: d, mentioned: named[0]! })
  }

  // Clients only on sheets (not in the client list) that are not already part of a name group above.
  for (const n of all) {
    if (n.listed || grouped.has(lower(n.name))) continue
    const key = `client-unlisted:${lower(n.name)}`
    if (!ignored.has(key)) out.push({ kind: 'client-unlisted', key, name: n.name, docs: docs.filter((d) => lower(d.client) === lower(n.name)) })
  }

  const none = docs.filter((d) => !d.client.trim() && !ignored.has(`no-client:${d.id}`))
  if (none.length) out.push({ kind: 'no-client', key: 'no-client', docs: none })

  for (const d of docs) {
    const ids = repeatedIds(d)
    const key = `repeated-ids:${d.id}:${ids.join(',')}`
    if (ids.length && !ignored.has(key)) out.push({ kind: 'repeated-ids', key, doc: d, ids })
  }
  return out
}

/** One client list entry from several spellings of the same client: `keep`'s details, blanks filled from the others. */
export function mergeClients(clients: Client[], keep: string, others: string[]): Client[] {
  const lower = (s: string) => s.trim().toLowerCase()
  const drop = new Set(others.map(lower).filter((n) => n !== lower(keep)))
  const parts = clients.filter((c) => drop.has(lower(c.name)))
  const base = clients.find((c) => lower(c.name) === lower(keep))
  if (!base) return clients
  const merged: Client = { ...base }
  for (const p of parts) {
    for (const k of ['priority', 'env', 'oipPoc', 'oipSpoc', 'bizomPoc', 'bizomSpoc', 'status'] as const) if (!merged[k]) merged[k] = p[k]
  }
  const ifaces = new Map<string, string>()
  for (const i of [...base.interfaces, ...parts.flatMap((p) => p.interfaces)]) if (i.trim() && !ifaces.has(lower(i))) ifaces.set(lower(i), i.trim())
  merged.interfaces = [...ifaces.values()]
  return clients.filter((c) => !drop.has(lower(c.name))).map((c) => (c === base ? merged : c))
}
