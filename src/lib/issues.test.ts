import { describe, expect, it } from 'vitest'
import { emptyClient, type Client } from './clients.ts'
import { clientKey, clientsNamedIn, findIssues, mergeClients, renumberRepeated, repeatedIds, similarClient, suggestClient } from './issues.ts'
import type { QaDoc, TestCase } from './types.ts'

const tc = (tcId: string): TestCase => ({ id: tcId + Math.random(), tcId, input: '', expected: '', actual: '', status: '', remarks: '', testType: 'Positive', evidence: [] })
function doc(id: string, client: string, interfaceName = `Iface_${id}`, ids: string[][] = [['TC_A_001']]): QaDoc {
  return {
    id, ticketNo: '1', client, interfaceName, flow: 'API to API', date: '01-01-2026', ticketNotes: '', evidence: [],
    steps: ids.map((s, i) => ({ id: `s${i}`, presetId: 'x', title: 'x', apiUsed: '', cases: s.map(tc) })),
    createdAt: '2026-01-01', updatedAt: '2026-01-01',
  }
}
const client = (name: string, interfaces: string[] = []): Client => ({ ...emptyClient(name), interfaces })

describe('client names', () => {
  it('treats case, spaces, Ltd and a plural s as the same client', () => {
    expect(clientKey('JK Cements Ltd.')).toBe(clientKey('jk_cement'))
    expect(clientKey('Glass')).toBe('glass')
    expect(similarClient('UTCL_Ultra Tech', 'UltraTech')).toBe(true)
    expect(similarClient('Mankind Agritech', 'Mankind Agrotech')).toBe(true)
    expect(similarClient('JK Cement', 'JK Lakshmi Cement')).toBe(false)
    expect(similarClient('Basco', 'Bosch')).toBe(false)
  })

  it('suggests the client list spelling, or the client the interface is mapped to', () => {
    const list = [client('JK Cements', ['JKC_Orders']), client('Okaya')]
    expect(suggestClient('JK cement', 'Other', list)).toEqual({ name: 'JK Cements', why: 'spelling', similar: [] })
    expect(suggestClient('Okaya', 'JKC_Orders', list)).toEqual({ name: 'JK Cements', why: 'interface', similar: [] })
    expect(suggestClient('Okayaa', '', list)).toEqual({ name: 'Okayaa', why: '', similar: ['Okaya'] })
    expect(suggestClient('Okaya', '', list).why).toBe('')
  })

  it('finds the same client under two names, interfaces filed under another client, unlisted and missing clients', () => {
    const list = [client('JK Cements', ['JKC_Orders']), client('Okaya')]
    const docs = [doc('a', 'JK Cement'), doc('b', 'JK Cements'), doc('c', 'Okaya', 'JKC_Orders'), doc('d', 'Newco'), doc('e', '')]
    const issues = findIssues(docs, list)
    expect(issues.map((i) => i.kind)).toEqual(['client-names', 'client-interface', 'client-unlisted', 'no-client'])
    const names = issues[0]!
    expect(names.kind === 'client-names' && names.suggested).toBe('JK Cements')
    // Ignored ones stay away. "Not the same client" leaves JK Cement as a client missing from the list.
    const ignored = new Set(issues.map((i) => i.key))
    expect(findIssues(docs, list, ignored).map((i) => i.kind)).toEqual(['client-unlisted', 'no-client'])
    expect(findIssues(docs, list, new Set([...ignored, 'client-unlisted:jk cement', 'no-client:e']))).toEqual([])
    // Listed clients that only look alike are separate clients; a sheet spelling still matches them.
    const sub = [client('GCPL GT'), client('GCPL MT'), client('LIVPURE'), client('LIVPURE_SF')]
    expect(findIssues([doc('x', 'GCPL GT')], sub)).toEqual([])
    const [liv] = findIssues([doc('y', 'Livpure SF')], sub)
    expect(liv?.kind === 'client-names' && [liv.names.map((n) => n.name), liv.suggested]).toEqual([['LIVPURE_SF', 'Livpure SF'], 'LIVPURE_SF'])
  })

  it('merges client list entries, keeping one and filling its blanks', () => {
    const merged = mergeClients([{ ...client('JK Cements', ['A']), oipPoc: '' }, { ...client('JK Cement', ['B', 'a']), oipPoc: 'Aby' }, client('Okaya')], 'JK Cements', ['JK Cement'])
    expect(merged.map((c) => c.name)).toEqual(['JK Cements', 'Okaya'])
    expect(merged[0]!.interfaces).toEqual(['A', 'B'])
    expect(merged[0]!.oipPoc).toBe('Aby')
  })
})

describe('interface and client', () => {
  it('finds the same interface under two clients, and interface names that name another client', () => {
    const list = [client('Allana Meat'), client('Navbharat'), client('Hero Cycle'), client('Basco Paints')]
    expect(clientsNamedIn('Order_status_HeroCycle_API_To_Bizom', list)).toEqual(['Hero Cycle'])
    const docs = [
      doc('a', 'Allana Meat', 'PrimaryPriceMaster_Navbharat_API_To_Bizom_API_Dev'),
      doc('b', 'Navbharat', 'PrimaryPriceMaster_Navbharat_API_To_Bizom_API_Dev'),
      doc('c', 'Basco Paints', 'Order_status_HeroCycle_API_To_Bizom'),
      doc('d', 'Basco Paints', 'Statement_Basco_DB_To_Bizom_API_Dev'),
      doc('e', 'Hero Cycle', 'Order_status_HeroCycle_API_To_HeroCycle_API'),
    ]
    const found = findIssues(docs, list)
    expect(found.map((i) => i.kind)).toEqual(['interface-clients', 'client-mention'])
    expect(found[0]!.kind === 'interface-clients' && found[0].clients).toEqual(['Navbharat', 'Allana Meat'])
    expect(found[1]!.kind === 'client-mention' && [found[1].doc.id, found[1].mentioned]).toEqual(['c', 'Hero Cycle'])
  })
})

describe('repeated test case IDs', () => {
  it('finds and renumbers them, the first use keeps its ID', () => {
    const d = doc('a', 'X', 'I', [['TC_CL_API_001', 'TC_CL_API_002'], ['TC_CL_API_001', 'TC_CL_API_003']])
    expect(repeatedIds(d)).toEqual(['TC_CL_API_001'])
    const fixed = renumberRepeated(d)
    expect(fixed.steps.flatMap((s) => s.cases.map((c) => c.tcId))).toEqual(['TC_CL_API_001', 'TC_CL_API_002', 'TC_CL_API_004', 'TC_CL_API_003'])
    expect(repeatedIds(fixed)).toEqual([])
    expect(findIssues([d], []).map((i) => i.kind)).toEqual(['client-unlisted', 'repeated-ids'])
  })
})
