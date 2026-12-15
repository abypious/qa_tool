import { ClipboardCheck, Cloud, Download, FileInput, FileOutput, GitCompareArrows, KeyRound, ListChecks, Settings2, Upload } from 'lucide-react'
import { presetById } from '../lib/library.ts'
import { cx } from './ui.tsx'

const ICONS: Record<string, [typeof KeyRound, string]> = {
  'bizom-token': [KeyRound, 'bg-[#fef7e0] text-[#b06000]'],
  'client-token': [KeyRound, 'bg-[#fef7e0] text-[#b06000]'],
  'bizom-report': [Cloud, 'bg-[#e8f0fe] text-[#1967d2]'],
  'bizom-report-s3': [Cloud, 'bg-[#e8f0fe] text-[#1967d2]'],
  'bizom-get': [Download, 'bg-[#e8f0fe] text-[#1967d2]'],
  'client-get': [Download, 'bg-[#e8f0fe] text-[#1967d2]'],
  'file-read': [FileInput, 'bg-[#e6f4ea] text-[#137333]'],
  'file-write': [FileOutput, 'bg-[#e6f4ea] text-[#137333]'],
  'bizom-post': [Upload, 'bg-[#f3e8fd] text-[#8430ce]'],
  'client-post': [Upload, 'bg-[#f3e8fd] text-[#8430ce]'],
  mapping: [GitCompareArrows, 'bg-[#fce8e6] text-[#c5221f]'],
  requirement: [ListChecks, 'bg-[#fce8e6] text-[#c5221f]'],
  job: [Settings2, 'bg-pill text-muted'],
}

export function PresetIcon({ id, size = 'md' }: { id: string; size?: 'sm' | 'md' }) {
  const [Icon, color] = ICONS[id] ?? [ClipboardCheck, 'bg-pill text-muted']
  return (
    <span className={cx('grid shrink-0 place-items-center rounded-xl', color, size === 'sm' ? 'h-8 w-8' : 'h-10 w-10')} title={presetById(id)?.name}>
      <Icon size={size === 'sm' ? 16 : 20} />
    </span>
  )
}
