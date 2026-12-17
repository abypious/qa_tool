import { Braces, ClipboardCheck, Cloud, Cpu, Database, Download, FileInput, FileOutput, GitCompareArrows, KeyRound, ListChecks, Repeat, Settings2, Upload } from 'lucide-react'
import { presetById } from '../lib/library.ts'
import { STAGE, stageOf } from '../lib/stage.ts'
import { cx } from './ui.tsx'

const ICONS: Record<string, typeof KeyRound> = {
  'bizom-token': KeyRound,
  'client-token': KeyRound,
  'bizom-report': Cloud,
  'bizom-report-s3': Cloud,
  'bizom-get': Download,
  'client-get': Download,
  'source-api': Download,
  'dest-api': Upload,
  'source-db': Database,
  'dest-db': Database,
  'file-read': FileInput,
  'file-write': FileOutput,
  'bizom-post': Upload,
  'client-post': Upload,
  mapping: GitCompareArrows,
  requirement: ListChecks,
  job: Settings2,
  subloop: Repeat,
  graalvm: Cpu,
  'global-variable': Braces,
}

/** Team entries get the icon of their kind: group + what goes in API USED. */
function iconFor(id: string): typeof KeyRound {
  const known = ICONS[id]
  if (known) return known
  const p = presetById(id)
  if (!p) return ClipboardCheck
  const src = p.group === 'Source'
  return ({ token: KeyRound, get: Download, post: Upload, file: src ? FileInput : FileOutput, db: Database, check: ListChecks, job: Settings2, other: Braces } as const)[stageOf(id)]
}

/** The step's icon in the colour of its kind (token, get, post, SFTP file, database, check). */
export function PresetIcon({ id, size = 'md' }: { id: string; size?: 'sm' | 'md' }) {
  const Icon = iconFor(id)
  const c = STAGE[stageOf(id)]
  return (
    <span style={{ background: c.soft, color: c.strong }} className={cx('grid shrink-0 place-items-center rounded-xl', size === 'sm' ? 'h-8 w-8' : 'h-10 w-10')} title={presetById(id)?.name}>
      <Icon size={size === 'sm' ? 16 : 20} />
    </span>
  )
}
