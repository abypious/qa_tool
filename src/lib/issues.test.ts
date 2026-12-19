import { describe, expect, it } from 'vitest'
import { emptyClient, type Client } from './clients.ts'
import { clientFromName, clientKey, clientsNamedIn, findIssues, mergeClients, renumberRepeated, repeatedIds, similarClient, suggestClient } from './issues.ts'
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
    expect(clientKey('QK Tiles Ltd.')).toBe(clientKey('qk_tile'))
    expect(clientKey('Glass')).toBe('glass')
    expect(similarClient('STCR_Stone Crest', 'StoneCrest')).toBe(true)
    expect(similarClient('Kindle Agritech', 'Kindle Agrotech')).toBe(true)
    expect(similarClient('QK Tile', 'QK Lotus Tile')).toBe(false)
    expect(similarClient('Pelco', 'Pinto')).toBe(false)
  })

  it('suggests the client list spelling, or the client the interface is mapped to', () => {
    const list = [client('QK Tiles', ['QKT_Orders']), client('Zentro')]
    expect(suggestClient('QK tile', 'Other', list)).toEqual({ name: 'QK Tiles', why: 'spelling', similar: [] })
    expect(suggestClient('Zentro', 'QKT_Orders', list)).toEqual({ name: 'QK Tiles', why: 'interface', similar: [] })
    expect(suggestClient('Zentroa', '', list)).toEqual({ name: 'Zentroa', why: '', similar: ['Zentro'] })
    expect(suggestClient('Zentro', '', list).why).toBe('')
  })

  it('finds the same client under two names, interfaces filed under another client, unlisted and missing clients', () => {
    const list = [client('QK Tiles', ['QKT_Orders']), client('Zentro')]
    const docs = [doc('a', 'QK Tile'), doc('b', 'QK Tiles'), doc('c', 'Zentro', 'QKT_Orders'), doc('d', 'Newco'), doc('e', '')]
    const issues = findIssues(docs, list)
    expect(issues.map((i) => i.kind)).toEqual(['client-names', 'client-interface', 'client-unlisted', 'no-client'])
    const names = issues[0]!
    expect(names.kind === 'client-names' && names.suggested).toBe('QK Tiles')
    // Ignored ones stay away. "Not the same client" leaves QK Tile as a client missing from the list.
    const ignored = new Set(issues.map((i) => i.key))
    expect(findIssues(docs, list, ignored).map((i) => i.kind)).toEqual(['client-unlisted', 'no-client'])
    expect(findIssues(docs, list, new Set([...ignored, 'client-unlisted:qk tile', 'no-client:e']))).toEqual([])
    // Listed clients that only look alike are separate clients; a sheet spelling still matches them.
    const sub = [client('ZQPL GT'), client('ZQPL MT'), client('AQUAVIX'), client('AQUAVIX_SF')]
    expect(findIssues([doc('x', 'ZQPL GT')], sub)).toEqual([])
    const [liv] = findIssues([doc('y', 'Aquavix SF')], sub)
    expect(liv?.kind === 'client-names' && [liv.names.map((n) => n.name), liv.suggested]).toEqual([['AQUAVIX_SF', 'Aquavix SF'], 'AQUAVIX_SF'])
  })

  it('merges client list entries, keeping one and filling its blanks', () => {
    const merged = mergeClients([{ ...client('QK Tiles', ['A']), oipPoc: '' }, { ...client('QK Tile', ['B', 'a']), oipPoc: 'Aby' }, client('Zentro')], 'QK Tiles', ['QK Tile'])
    expect(merged.map((c) => c.name)).toEqual(['QK Tiles', 'Zentro'])
    expect(merged[0]!.interfaces).toEqual(['A', 'B'])
    expect(merged[0]!.oipPoc).toBe('Aby')
  })
})

describe('interface and client', () => {
  it('finds the same interface under two clients, and interface names that name another client', () => {
    const list = [client('Orvia Meats'), client('Sunvale'), client('Velo Cycle'), client('Pelco Paints')]
    expect(clientsNamedIn('Order_status_VeloCycle_API_To_Bizom', list)).toEqual(['Velo Cycle'])
    const docs = [
      doc('a', 'Orvia Meats', 'PrimaryPriceMaster_Sunvale_API_To_Bizom_API_Dev'),
      doc('b', 'Sunvale', 'PrimaryPriceMaster_Sunvale_API_To_Bizom_API_Dev'),
      doc('c', 'Pelco Paints', 'Order_status_VeloCycle_API_To_Bizom'),
      doc('d', 'Pelco Paints', 'Statement_Pelco_DB_To_Bizom_API_Dev'),
      doc('e', 'Velo Cycle', 'Order_status_VeloCycle_API_To_VeloCycle_API'),
    ]
    const found = findIssues(docs, list)
    expect(found.map((i) => i.kind)).toEqual(['interface-clients', 'client-mention'])
    expect(found[0]!.kind === 'interface-clients' && found[0].clients).toEqual(['Sunvale', 'Orvia Meats'])
    expect(found[1]!.kind === 'client-mention' && [found[1].doc.id, found[1].mentioned]).toEqual(['c', 'Velo Cycle'])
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

describe('client from the interface name', () => {
  const list = ['Sunvale', 'API Hub', 'QK Tiles', 'QK Dairy', 'Kestrel', 'Kestrel SAP', 'Brook Mills', 'Old Brand'].map((n) => ({ ...emptyClient(n), status: n === 'Old Brand' ? 'Stopped' : 'Active' }))

  it('finds a client named in it, never from words like API', () => {
    expect(clientFromName('PrimaryPriceMaster_Sunvale_API_To_Bizom_API_Dev', list)).toEqual({ name: 'Sunvale', why: 'name', others: [] })
    expect(clientFromName('Stock_Unknown_API_To_Bizom_API_Dev', list).name).toBe('')
  })

  it('prefers the whole name, and offers the look-alikes', () => {
    expect(clientFromName('Customer_SOA_Kestrel_File_To_Bizom_API_Dev', list)).toEqual({ name: 'Kestrel', why: 'name', others: ['Kestrel SAP'] })
  })

  it('reads short forms (QKT) and words earlier sheets used for one client', () => {
    expect(clientFromName('Primary_Pipeline_QKT_API_To_Bizom_API_Dev', list).name).toBe('QK Tiles')
    const docs = [{ interfaceName: 'Orders_Shopwell_API_To_Bizom_API_Dev', client: 'brook mills' }]
    expect(clientFromName('Stock_Shopwell_File_To_Bizom_API_Dev', list, docs)).toEqual({ name: 'Brook Mills', why: 'name', others: [] })
  })

  it('uses an earlier sheet of the same interface first', () => {
    expect(clientFromName('Orders_Sunvale_API_To_Bizom_API_Dev', list, [{ interfaceName: 'Orders_Sunvale_API_To_Bizom_API_Dev', client: 'QK Dairy' }])).toMatchObject({ name: 'QK Dairy', why: 'sheet' })
  })

  it('picks nothing when earlier sheets disagree, but offers them', () => {
    const docs = [{ interfaceName: 'A_Shopwell_API_To_Bizom_API', client: 'Sunvale' }, { interfaceName: 'B_Shopwell_File_To_Bizom_API', client: 'Brook Mills' }]
    expect(clientFromName('C_Shopwell_API_To_Bizom_API_Dev', list, docs)).toEqual({ name: '', why: '', others: ['Brook Mills', 'Sunvale'] }) // equal rank: the longer name first
  })
})
