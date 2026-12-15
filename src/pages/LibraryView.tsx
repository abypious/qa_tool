import { GROUPS, PRESETS } from '../lib/library.ts'
import { PresetIcon } from '../components/PresetIcon.tsx'

/** Read-only view of the step library, so the standard test cases can be reviewed. */
export function LibraryView() {
  return (
    <div className="min-h-0 flex-1 overflow-auto px-8 py-6">
      <h1 className="text-[26px]">Step library</h1>
      <p className="mt-1 max-w-3xl text-muted">
        These are the blocks you drag into a QA sheet, with the test cases each one adds. To change the team standard (IDs or wording), edit <code className="rounded bg-pill px-1">src/lib/library.ts</code>.
      </p>
      {GROUPS.map((g) => (
        <section key={g} className="mt-6">
          <h2 className="mb-2 text-sm font-medium text-muted">{g}</h2>
          <div className="grid gap-3 xl:grid-cols-2">
            {PRESETS.filter((p) => p.group === g).map((p) => (
              <div key={p.id} className="rounded-2xl border border-line p-4">
                <div className="flex items-center gap-3">
                  <PresetIcon id={p.id} />
                  <div>
                    <div className="font-medium">{p.name} <span className="ml-1 text-xs font-normal text-faint">step label “{p.title}”</span></div>
                    <div className="text-xs text-muted">{p.description}</div>
                  </div>
                </div>
                <ul className="mt-3 space-y-1 text-sm">
                  {[...p.cases.map((c) => ({ c, extra: false })), ...p.extras.map((c) => ({ c, extra: true }))].map(({ c, extra }) => (
                    <li key={c.tcId + c.expected} className="flex gap-3">
                      <span className="w-28 shrink-0 font-mono text-xs leading-5 text-primary">{c.tcId}</span>
                      <span className="flex-1 text-muted">
                        {c.input || c.expected.split('\n')[0] || '(written per interface)'}
                        {c.actual && <span className="ml-2 rounded bg-pass-soft px-1.5 py-0.5 text-[11px] text-pass" title={c.actual}>actual output prefilled</span>}
                        {c.status && <span className="ml-2 rounded bg-pass-soft px-1.5 py-0.5 text-[11px] text-pass">starts as {c.status}</span>}
                      </span>
                      <span className="w-20 shrink-0 text-right text-xs text-faint">{extra ? 'optional' : c.testType}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
