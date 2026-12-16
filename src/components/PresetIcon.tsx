import { ClipboardCheck, Cloud, Database, Download, FileInput, FileOutput, GitCompareArrows, KeyRound, ListChecks, Repeat, Settings2, Upload } from 'lucide-react'
import { presetById } from '../lib/library.ts'
import { cx } from './ui.tsx'

const ICONS: Record<string, [typeof KeyRound, string]> = {
  'bizom-token': [KeyRound, 'bg-[#fef7e0] text-[#b06000]'],
  'client-token': [KeyRound, 'bg-[#fef7e0] text-[#b06000]'],
  'bizom-report': [Cloud, 'bg-[#e8f0fe] text-[#1967d2]'],
  'bizom-report-s3': [Cloud, 'bg-[#e8f0fe] text-[#1967d2]'],
  'bizom-get': [Download, 'bg-[#e8f0fe] text-[#1967d2]'],
  'client-get': [Download, 'bg-[#e8f0fe] text-[#1967d2]'],
  'source-api': [Download, 'bg-[#e8f0fe] text-[#1967d2]'],
  'dest-api': [Upload, 'bg-[#f3e8fd] text-[#8430ce]'],
  'source-db': [Database, 'bg-[#e6f4ea] text-[#137333]'],
  'dest-db': [Database, 'bg-[#f3e8fd] text-[#8430ce]'],
  'file-read': [FileInput, 'bg-[#e6f4ea] text-[#137333]'],
  'file-write': [FileOutput, 'bg-[#e6f4ea] text-[#137333]'],
  'bizom-post': [Upload, 'bg-[#f3e8fd] text-[#8430ce]'],
  'client-post': [Upload, 'bg-[#f3e8fd] text-[#8430ce]'],
  mapping: [GitCompareArrows, 'bg-[#fce8e6] text-[#c5221f]'],
  requirement: [ListChecks, 'bg-[#fce8e6] text-[#c5221f]'],
  job: [Settings2, 'bg-pill text-muted'],
  subloop: [Repeat, 'bg-[#fce8e6] text-[#c5221f]'],
}

/** Team entries get the icon of their kind: group + what goes in API USED. */
function iconFor(id: string): [typeof KeyRound, string] {
  const known = ICONS[id]
  if (known) return known
  const p = presetById(id)
  if (!p) return [ClipboardCheck, 'bg-pill text-muted']
  if (p.group === 'Authentication') return ICONS['bizom-token']!
  if (p.group === 'Checks') return [ListChecks, 'bg-[#fce8e6] text-[#c5221f]']
  const src = p.group === 'Source'
  if (p.apiLabel === 'SFTP connection') return ICONS[src ? 'file-read' : 'file-write']!
  if (p.apiLabel === 'DB connection') return ICONS[src ? 'source-db' : 'dest-db']!
  return ICONS[src ? 'source-api' : 'dest-api']!
}

export function PresetIcon({ id, size = 'md' }: { id: string; size?: 'sm' | 'md' }) {
  const [Icon, color] = iconFor(id)
  return (
    <span className={cx('grid shrink-0 place-items-center rounded-xl', color, size === 'sm' ? 'h-8 w-8' : 'h-10 w-10')} title={presetById(id)?.name}>
      <Icon size={size === 'sm' ? 16 : 20} />
    </span>
  )
}
