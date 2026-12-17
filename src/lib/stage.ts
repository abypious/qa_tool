import { presetById } from './library.ts'

/** What a step does, for its colour: token, get, post, file (SFTP), database or a check. */
export type StageKind = 'token' | 'get' | 'post' | 'file' | 'db' | 'check' | 'job' | 'other'

export const STAGE: Record<StageKind, { label: string; soft: string; strong: string; edge: string }> = {
  token: { label: 'Token', soft: '#fef7e0', strong: '#b06000', edge: '#f9ab00' },
  get: { label: 'Get', soft: '#e8f0fe', strong: '#1967d2', edge: '#1a73e8' },
  post: { label: 'Post', soft: '#f3e8fd', strong: '#8430ce', edge: '#a142f4' },
  file: { label: 'SFTP file', soft: '#e6f4ea', strong: '#137333', edge: '#1e8e3e' },
  db: { label: 'Database', soft: '#feefe3', strong: '#b3500a', edge: '#e8710a' },
  check: { label: 'Check', soft: '#fce8e6', strong: '#c5221f', edge: '#d93025' },
  job: { label: 'Job', soft: '#f1f3f4', strong: '#5f6368', edge: '#80868b' },
  other: { label: 'Other', soft: '#e4f7fb', strong: '#007b83', edge: '#12a4af' },
}

export function stageOf(presetId: string): StageKind {
  if (presetId === 'job') return 'job'
  const p = presetById(presetId)
  if (!p) return 'check'
  if (p.group === 'Authentication') return 'token'
  if (p.group === 'Checks') return 'check'
  if (p.group === 'Other') return 'other'
  if (p.apiLabel === 'SFTP connection') return 'file'
  if (p.apiLabel === 'DB connection') return 'db'
  return p.group === 'Source' ? 'get' : 'post'
}
