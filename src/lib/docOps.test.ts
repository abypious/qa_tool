import { describe, expect, it } from 'vitest'
import { copyCase, copyImage, findCase, insertBlankCase, moveCase, moveImage, parseTsv, removeCase, removeImage, shiftCase } from './docOps.ts'
import { stepFromPreset } from './library.ts'
import type { QaDoc } from './types.ts'

function doc(): QaDoc {
  const get = stepFromPreset('client-get')
  const post = stepFromPreset('bizom-post')
  get.cases[0]!.evidence = ['a', 'b']
  return { id: 'd', ticketNo: '', client: '', interfaceName: 'X', flow: 'API to API', date: '', ticketNotes: '', steps: [get, post], evidence: [
    { id: 'a', name: 'a.png', dataUrl: 'data:image/png;base64,AA', width: 1, height: 1 },
    { id: 'b', name: 'b.png', dataUrl: 'data:image/png;base64,BB', width: 1, height: 1 },
  ], createdAt: '', updatedAt: '' }
}
const ids = (d: QaDoc, i: number) => d.steps[i]!.cases.map((c) => c.id)

describe('test cases between steps', () => {
  it('moves a test case from Get API to Post API, before a given case or at the end', () => {
    const d = doc()
    const moving = d.steps[0]!.cases[0]!.id
    const target = d.steps[1]!.cases[1]!.id
    const out = moveCase(d, moving, d.steps[1]!.id, target)
    expect(ids(out, 0)).not.toContain(moving)
    expect(ids(out, 1).indexOf(moving)).toBe(ids(out, 1).indexOf(target) - 1)
    const end = moveCase(d, moving, d.steps[1]!.id, null)
    expect(ids(end, 1).at(-1)).toBe(moving)
    expect(end.evidence).toHaveLength(2) // screenshots go with it
  })

  it('copies a test case with the next free TC ID and shares its screenshots', () => {
    const d = doc()
    const src = d.steps[0]!.cases[0]!
    const { doc: out, id } = copyCase(d, src, d.steps[1]!.id, null)
    const copy = findCase(out, id)!
    expect(copy.step.id).toBe(d.steps[1]!.id)
    expect(copy.c.tcId).not.toBe(src.tcId)
    expect(copy.c.tcId.replace(/\d+$/, '')).toBe(src.tcId.replace(/\d+$/, ''))
    expect(copy.c.evidence).toEqual(['a', 'b'])
    // deleting the original keeps the screenshots the copy still uses
    expect(removeCase(out, src.id).evidence).toHaveLength(2)
    expect(removeCase(d, src.id).evidence).toHaveLength(0)
  })

  it('inserts, shifts and deletes rows', () => {
    const d = doc()
    const first = d.steps[0]!.cases[0]!.id
    const { doc: out, id } = insertBlankCase(d, first, true)
    expect(ids(out, 0)[1]).toBe(id)
    expect(ids(shiftCase(out, id, -1), 0)[0]).toBe(id)
    expect(shiftCase(out, first, -1)).toBe(out)
  })
})

describe('screenshots between test cases', () => {
  it('reorders, moves, copies and deletes screenshots', () => {
    const d = doc()
    const from = d.steps[0]!.cases[0]!.id
    const to = d.steps[1]!.cases[0]!.id
    expect(findCase(moveImage(d, 'b', from, from, 'a'), from)!.c.evidence).toEqual(['b', 'a'])
    const moved = moveImage(d, 'a', from, to, null)
    expect(findCase(moved, from)!.c.evidence).toEqual(['b'])
    expect(findCase(moved, to)!.c.evidence).toEqual(['a'])
    const copied = copyImage(d, 'a', to, null)
    expect(copied.evidence).toHaveLength(3)
    expect(findCase(copied, from)!.c.evidence).toEqual(['a', 'b'])
    expect(removeImage(d, 'a', from).evidence.map((e) => e.id)).toEqual(['b'])
  })
})

it('reads cells copied from Excel / Google Sheets', () => {
  expect(parseTsv('a\tb\nc\td\n')).toEqual([['a', 'b'], ['c', 'd']])
  expect(parseTsv('"line 1\nline 2"\tx')).toEqual([['line 1\nline 2', 'x']])
  expect(parseTsv('say ""hi""')).toEqual([['say ""hi""']])
  expect(parseTsv('"q ""x"""\t1')).toEqual([['q "x"', '1']])
})
