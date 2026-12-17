import { expect, it } from 'vitest'
import { defaultChoices, diffDocs, duplicateGroups, identical, keeperOf, maybeIdentical, mergeDocs } from './dupes.ts'
import { stepFromPreset } from './library.ts'
import { ticketUrl, type QaDoc } from './types.ts'

const PNG = 'data:image/png;base64,iVBORw0KGgo='
function doc(id: string, created: string): QaDoc {
  const steps = [stepFromPreset('bizom-token'), stepFromPreset('client-get')]
  steps[1]!.cases[0]!.evidence = [`img-${id}`]
  return { id, ticketNo: '86526', client: 'C', interfaceName: 'Orders_API_To_Bizom_API_Dev', flow: 'API to API', date: '15-12-2026', ticketNotes: '',
    steps, evidence: [{ id: `img-${id}`, name: 's.png', dataUrl: PNG, width: 1, height: 1 }], createdAt: created, updatedAt: created }
}

it('treats copies with different ids and dates as identical', () => {
  const a = doc('a', '2026-12-01'), b = doc('b', '2026-12-02')
  expect(identical(a, b)).toBe(true)
  expect(duplicateGroups([a, b, { ...doc('c', 'x'), interfaceName: 'Other' }]).map((g) => g.map((d) => d.id))).toEqual([['a', 'b']])
  expect(keeperOf([b, a]).id).toBe('a') // the original
  expect(keeperOf([a, { ...b, drive: { fileId: 'f', link: 'l', savedAt: '' } }]).id).toBe('b') // the one on Drive
  expect(duplicateGroups([a, { ...b, ticketNo: '1' }])).toEqual([]) // same interface, other ticket: not a duplicate
})

it('lists the differences and merges the chosen side', () => {
  const a = doc('a', '2026-12-01'), b = doc('b', '2026-12-02')
  b.client = 'Client B'
  b.steps[1]!.cases[0]!.actual = 'response from B'
  b.steps[1]!.cases[0]!.status = 'Passed'
  b.steps[1]!.cases.push({ ...b.steps[1]!.cases[0]!, id: 'new', tcId: 'TC_CL_API_099', evidence: [] })
  a.steps[1]!.cases.splice(1, 1) // a test case only B has
  b.evidence[0]!.dataUrl = PNG + 'AA' // a different screenshot
  expect(identical(a, b)).toBe(false)
  const items = diffDocs(a, b)
  expect(items.map((i) => i.kind).sort()).toEqual(['case', 'header', 'onlyB', 'onlyB'])
  const changed = items.find((i) => i.kind === 'case')!
  expect(changed.kind === 'case' && changed.fields.map((f) => f.field)).toEqual(['actual', 'status', 'screenshots'])

  // B is newer: by default its changes win and nothing is dropped
  const merged = mergeDocs(a, b, items, defaultChoices(items, 'b'))
  expect(merged.id).toBe('a')
  expect(merged.client).toBe('Client B')
  const c = merged.steps[1]!.cases.find((x) => x.tcId === b.steps[1]!.cases[0]!.tcId)!
  expect(c.actual).toBe('response from B')
  expect(merged.evidence.find((e) => e.id === c.evidence[0])!.dataUrl).toBe(PNG + 'AA')
  expect(merged.steps[1]!.cases.map((x) => x.tcId)).toContain('TC_CL_API_099')

  // keeping everything from A gives A back
  const keepA = mergeDocs(a, b, items, Object.fromEntries(items.map((i) => [i.key, 'a'])))
  expect(identical(keepA, a)).toBe(true)
})

it('links ticket numbers to Redmine', () => {
  expect(ticketUrl('86526')).toBe('https://greenpine.idc.tarento.com/issues/86526')
  expect(ticketUrl(' #86526 ')).toBe('https://greenpine.idc.tarento.com/issues/86526')
  expect(ticketUrl('')).toBeNull()
  expect(ticketUrl('ABC-1')).toBeNull()
})

it('pairs TC_API_003 with TC_BZ_API_003 / TC_CL_API_003 (one difference, not two cases)', () => {
  const a = doc('a', '2026-12-01'), b = doc('b', '2026-12-02')
  b.steps[0]!.cases[1]!.tcId = 'TC_API_002' // one copy from before the BZ / CL names
  b.steps[0]!.cases[1]!.input += ' (edited)'
  const items = diffDocs(a, b)
  expect(items.map((i) => i.kind)).toEqual(['case'])
  const merged = mergeDocs(a, b, items, { [items[0]!.key]: 'b' })
  expect(merged.steps[0]!.cases.map((c) => c.tcId)).toEqual(['TC_BZ_API_001', 'TC_API_002'])
})

it('tells copies apart from the text alone, before downloading screenshots', () => {
  const lazy = (d: QaDoc): QaDoc => ({ ...d, evidence: d.evidence.map((e) => ({ ...e, dataUrl: '' })) })
  const a = doc('a', '1'), b = doc('b', '2')
  expect(maybeIdentical(lazy(a), lazy(b))).toBe(true) // may be the same: the pictures decide
  b.steps[1]!.cases[0]!.actual = 'other'
  expect(maybeIdentical(lazy(a), lazy(b))).toBe(false)
  const c = doc('c', '3'); c.evidence[0]!.width = 900
  expect(maybeIdentical(lazy(a), lazy(c))).toBe(false) // a screenshot of another size
})
