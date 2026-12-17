import { deleteDoc, getDoc, saveDoc } from './store.ts'
import { duplicateGroups, identical, keeperOf, maybeIdentical } from './dupes.ts'
import type { QaDoc } from './types.ts'

/** Pairs of copies someone chose to keep ("Keep both"), so they are not raised again. */
const KEPT = 'qa:duplicates-kept'
export const pairKey = (x: QaDoc, y: QaDoc) => [x.id, y.id].sort().join('+')
export const keptPairs = () => new Set<string>(JSON.parse(localStorage.getItem(KEPT) ?? '[]') as string[])
export function keepBoth(a: QaDoc, b: QaDoc) {
  const kept = keptPairs()
  kept.add(pairKey(a, b))
  localStorage.setItem(KEPT, JSON.stringify([...kept]))
}

/**
 * The same QA saved twice: identical copies are reduced to one (removed counts them); copies that differ
 * are handed to onPending as they are found. The list has the text, so copies that differ there are shown
 * without downloading screenshots; only copies that look the same have their screenshots compared.
 */
export async function scanDuplicates(list: QaDoc[], onPending: (pairs: { a: QaDoc; b: QaDoc }[]) => void): Promise<{ pending: { a: QaDoc; b: QaDoc }[]; removed: number }> {
  const pending: { a: QaDoc; b: QaDoc }[] = []
  let removed = 0
  const kept = keptPairs()
  for (const g of duplicateGroups(list)) {
    const keep = keeperOf(g)
    for (const d of g) {
      if (d.id === keep.id || kept.has(pairKey(keep, d))) continue
      if (!maybeIdentical(keep, d)) { pending.push({ a: keep, b: d }); onPending([...pending]); continue }
      const [fa, fd] = await Promise.all([getDoc(keep.id), getDoc(d.id)].map((p) => p.catch(() => undefined)))
      if (!fa || !fd) continue
      if (identical(fa, fd)) { await deleteDoc(d.id); removed++ }
      else { pending.push({ a: keep, b: d }); onPending([...pending]) }
    }
  }
  onPending(pending)
  return { pending, removed }
}

/** Resolver items someone marked "Ignore" (kept in this browser). */
const IGNORED = 'qa.resolver.ignored'
export const ignoredIssues = () => new Set<string>(JSON.parse(localStorage.getItem(IGNORED) ?? '[]') as string[])
export function ignoreIssue(key: string) {
  const s = ignoredIssues()
  s.add(key)
  localStorage.setItem(IGNORED, JSON.stringify([...s]))
}

/** Files sheets under another client name (the text is enough: screenshots stay where they are). */
export async function setClientOf(ids: string[], client: string): Promise<void> {
  for (const id of ids) {
    const d = await getDoc(id, { lazyImages: true })
    if (!d || d.client === client) continue
    await saveDoc({ ...d, client, updatedAt: new Date().toISOString() })
  }
}
