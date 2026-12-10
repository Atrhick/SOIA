'use client'

import type { SavedSetupOption } from '@/lib/event-plans/saved-templates'
import { cn } from '@/lib/utils'
import { KIND_LABEL, fmtDay, plural } from './overview-format'
import type { SetupTemplate } from './setup-client'

/** A saved template as the set-up page's template shape (teams with offsets, counts). */
export function savedSetupTemplate(s: SavedSetupOption): SetupTemplate {
  return {
    kind: s.kind,
    label: s.name,
    blurb: `From ${s.fromEventName} · ${fmtDay(s.fromEventDay, { year: true })}`,
    teams: s.teams.map((t) => ({ key: t.key, name: t.name, owns: t.owns, doesntOwn: t.doesntOwn, tasks: t.tasks, offsets: t.offsets, adultsOnly: t.adultsOnly })),
    tasks: s.taskCount,
    milestones: s.milestoneCount,
  }
}

/** "12 run-of-show rows · 5 what-ifs · 14 budget lines (names only)", or null when there is nothing extra. */
export function savedExtrasLine(s: SavedSetupOption): string | null {
  const parts: string[] = []
  if (s.extras.rosRows) parts.push(plural(s.extras.rosRows, 'run-of-show row'))
  if (s.extras.whatIfs) parts.push(plural(s.extras.whatIfs, '"if something goes wrong" entry', '"if something goes wrong" entries'))
  if (s.extras.budgetLines) parts.push(`${plural(s.extras.budgetLines, 'budget line')}${s.extras.amountsKept ? ' with planned amounts' : ' (names only)'}`)
  return parts.length ? parts.join(' · ') : null
}

/**
 * Set-up step 1, "Saved" group (SPEC P3-9): templates saved from finished plans, under the built-in ones.
 * Same radio group (name="template") as the built-ins, so arrow keys move across both. Renders nothing when
 * there are no saved templates (the coach set-up passes none).
 */
export function SavedTemplatesPicker({
  saved,
  savedId,
  onPick,
}: {
  saved: SavedSetupOption[] | undefined
  savedId: string | null
  onPick: (s: SavedSetupOption) => void
}) {
  if (!saved || saved.length === 0) return null
  return (
    <div className="mt-4">
      <p id="saved-templates-h" className="text-sm font-semibold text-gray-900">Saved</p>
      <p className="text-[13px] text-gray-600">Start from a plan saved with Save as template. Its dates move to this event.</p>
      <div role="group" aria-labelledby="saved-templates-h" className="mt-2 grid grid-cols-1 gap-3 md:grid-cols-2">
        {saved.map((s) => {
          const checked = savedId === s.id
          const extras = savedExtrasLine(s)
          return (
            <label
              key={s.id}
              className={cn(
                'flex min-h-[44px] cursor-pointer gap-3 rounded-lg border-2 p-3.5',
                checked ? 'border-primary-700 bg-primary-50' : 'border-gray-200 bg-white hover:border-gray-300'
              )}
            >
              <input type="radio" name="template" value={`saved:${s.id}`} checked={checked} onChange={() => onPick(s)} className="mt-1 h-4 w-4 flex-none" />
              <span className="flex min-w-0 flex-col gap-1">
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 break-words font-semibold text-gray-900">
                  {s.name}
                  <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700">{KIND_LABEL[s.kind]}</span>
                </span>
                <span className="break-words text-[13px] text-gray-600">
                  From {s.fromEventName} · {fmtDay(s.fromEventDay, { year: true })}
                </span>
                <span className="text-[13px] text-gray-600">
                  {plural(s.teamCount, 'team')} · {plural(s.taskCount, 'task')} · {plural(s.milestoneCount, 'milestone')}
                </span>
                {extras && <span className="text-[13px] text-gray-600">Also: {extras}</span>}
              </span>
            </label>
          )
        })}
      </div>
    </div>
  )
}
