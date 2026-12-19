import type { User } from './users.ts'
import { maskSecrets } from '../src/lib/mask.ts'

/**
 * What a client reviewer may do: read the sheets of their own client(s), their screenshots, and the
 * comments on them, and write comments and replies. Every other route is refused (deny by default):
 * no editing, deleting, exporting, Drive, client list, step library, users or people list.
 * (Their "Download report" is built in the browser from the sheet as they get it here, masked.)
 */

const key = (s: unknown) => String(s ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '')

/** The environments of a client list entry: "New Prod, Old Prod" → ['new prod', 'old prod']. */
export const envsOf = (env: unknown) => String(env ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)

/**
 * The clients a reviewer may see: the ones named for them, plus every client of the client list in one
 * of their environments (New Prod, Old Prod…), so a client added to New Prod later is included too.
 */
export function reviewerScope(u: Pick<User, 'clients' | 'envs'>, clientList: { name: string; env?: string }[]): Set<string> {
  const envs = new Set((u.envs ?? []).map((e) => e.trim().toLowerCase()))
  const names = [...(u.clients ?? []), ...(envs.size ? clientList.filter((c) => envsOf(c.env).some((e) => envs.has(e))).map((c) => c.name) : [])]
  return new Set(names.map(key).filter(Boolean))
}

/** The sheet belongs to one of the reviewer's clients. */
export const reviewerSees = (scope: Set<string>, sheet: Record<string, unknown> | undefined) =>
  !!sheet && !!key(sheet.client) && scope.has(key(sheet.client))

const ROUTES: [method: string, path: RegExp][] = [
  ['GET', /^\/api\/sheets$/],
  ['GET', /^\/api\/sheets\/[\w-]+$/],
  ['GET', /^\/api\/sheets\/[\w-]+\/images\/[\w.-]+$/],
  ['GET', /^\/api\/comments$/],
  ['POST', /^\/api\/comments$/],
  ['POST', /^\/api\/comments\/[\w-]+\/replies$/],
  // Their own profile: see what is kept about them, and delete it.
  ['GET', /^\/api\/me$/],
  ['DELETE', /^\/api\/me$/],
  ['PUT', /^\/api\/me\/avatar$/],
]

/** Routes open to reviewers (the per-sheet client check is done in each route). */
export const reviewerRoute = (method: string, path: string) => ROUTES.some(([m, p]) => m === method && p.test(path))

type Case = Record<string, unknown>
type Step = { apiUsed?: unknown; cases?: Case[] } & Record<string, unknown>
const mask = (v: unknown) => (typeof v === 'string' ? maskSecrets(v) : v)

/**
 * A sheet as a reviewer gets it: without the team's ticket notes, Drive link and OIP job, and with passwords,
 * tokens and SFTP / DB credentials masked in every text (as in an exported sheet).
 */
export function forReviewer<T extends Record<string, unknown>>(sheet: T): T {
  const { ticketNotes: _n, drive: _d, oip: _o, ...rest } = sheet
  const steps = Array.isArray(rest.steps) ? (rest.steps as Step[]).map((s) => ({
    ...s,
    apiUsed: mask(s.apiUsed),
    cases: (s.cases ?? []).map((c) => ({ ...c, input: mask(c.input), expected: mask(c.expected), actual: mask(c.actual), remarks: mask(c.remarks) })),
  })) : rest.steps
  return { ...rest, steps } as unknown as T
}
