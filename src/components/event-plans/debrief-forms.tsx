'use client'

import { useId, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { kit } from '@/components/ui/kit/styles'
import { addLesson, saveDebriefGoals, saveDebriefSettings, saveTeamDebrief, updateLesson } from '@/lib/actions/event-plan-debrief'
import { offsetLabel } from '@/lib/event-plans/dates'
import { ANSWER_MAX, LESSON_KIND_LABEL, LESSON_MAX, MAX_CUSTOM_GOALS, type DebriefPageDTO, type DebriefLessonRow, type TeamAnswer } from '@/lib/event-plans/debrief'
import type { DebriefGoalRow, DebriefLessonKindValue } from '@/lib/event-plans/types'
import { cn } from '@/lib/utils'
import { bad, useFieldErrors } from './ros-forms'
import { useReturnFocus } from './task-row'
import { nb, NoBreak } from '@/components/ui/no-break'

const label = 'mb-1 block text-sm font-semibold text-gray-900'
const input = cn(kit.input, 'h-11 rounded-lg')
const area = cn(kit.textarea, 'rounded-lg')
const btnPrimary = cn(kit.primary, 'h-11 rounded-lg px-4 text-sm')
const btnSecondary = cn(kit.secondary, 'h-11 rounded-lg px-4 text-sm')

function Shell({
  open,
  onClose,
  pending,
  title,
  description,
  returnFocusTo,
  children,
}: {
  open: boolean
  onClose: () => void
  pending: boolean
  title: string
  description: string
  returnFocusTo?: () => HTMLElement | null
  children: React.ReactNode
}) {
  const onCloseAutoFocus = useReturnFocus(open, returnFocusTo)
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader className="pr-10 text-left">
          <DialogTitle className="text-lg font-semibold"><NoBreak>{title}</NoBreak></DialogTitle>
          <DialogDescription className="text-sm text-gray-700"><NoBreak>{description}</NoBreak></DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}

function Buttons({ pending, onClose, children }: { pending: boolean; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <button type="button" onClick={onClose} disabled={pending} className={btnSecondary}>
        Cancel
      </button>
      {children}
    </div>
  )
}

// ============================================
// Facilitator and meeting day
// ============================================

type DetailsField = 'heldOn' | 'heldAt' | 'facilitator'

export function DebriefDetailsDialog({ d, open, onClose }: { d: DebriefPageDTO; open: boolean; onClose: () => void }) {
  const router = useRouter()
  const id = useId()
  const [heldOn, setHeldOn] = useState(d.heldOn ?? d.meetingDay ?? '')
  const [heldAt, setHeldAt] = useState(d.heldAt ?? '18:00')
  const [facilitatorId, setFacilitatorId] = useState(d.facilitator?.id ?? '')
  const f = useFieldErrors<DetailsField>(id)
  const [pending, startTransition] = useTransition()

  function submit(e: React.FormEvent) {
    e.preventDefault()
    f.setErr(null)
    const at = heldAt.trim()
    if (at && !/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) return f.fail('heldAt', 'Write the time as 24-hour, like 18:00.')
    startTransition(async () => {
      const r = await saveDebriefSettings({ planId: d.planId, heldOn: heldOn || null, heldAt: at || null, facilitatorId: facilitatorId || null })
      if (!r.ok) return f.fail(/time/i.test(r.error) ? 'heldAt' : /facilitator|adult/i.test(r.error) ? 'facilitator' : /date/i.test(r.error) ? 'heldOn' : null, r.error)
      router.refresh()
      onClose()
    })
  }

  return (
    <Shell open={open} onClose={onClose} pending={pending} title="Debrief meeting" description="When the debrief is held and who runs it. Best not the event lead, so they can listen.">
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor={`${id}-heldOn`} className={label}>
              Day
            </label>
            <input {...f.field('heldOn')} type="date" value={heldOn} onChange={(e) => setHeldOn(e.target.value)} className={cn(input, f.err?.field === 'heldOn' && bad)} />
            <NoBreak>{f.message('heldOn')}</NoBreak>
          </div>
          <div>
            <label htmlFor={`${id}-heldAt`} className={label}>
              Time
            </label>
            <input
              {...f.field('heldAt', `${id}-heldAt-hint`)}
              value={heldAt}
              onChange={(e) => setHeldAt(e.target.value)}
              placeholder="18:00"
              inputMode="numeric"
              autoComplete="off"
              className={cn(input, f.err?.field === 'heldAt' && bad)}
            />
            <p id={`${id}-heldAt-hint`} className="mt-1 text-xs text-gray-600">
              <NoBreak>24-hour</NoBreak>, in the plan&apos;s time zone
            </p>
            <NoBreak>{f.message('heldAt')}</NoBreak>
          </div>
        </div>
        <div>
          <label htmlFor={`${id}-facilitator`} className={label}>
            Facilitator
          </label>
          <select {...f.field('facilitator')} value={facilitatorId} onChange={(e) => setFacilitatorId(e.target.value)} className={cn(input, f.err?.field === 'facilitator' && bad)}>
            <option value="">Not chosen yet</option>
            {d.adults.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {a.id === d.eventLead.id ? ' (event lead)' : ''}
              </option>
            ))}
          </select>
          <NoBreak>{f.message('facilitator')}</NoBreak>
        </div>
        {f.general()}
        <Buttons pending={pending} onClose={onClose}>
          <button type="submit" disabled={pending} className={btnPrimary}>
            {pending ? 'Saving…' : 'Save'}
          </button>
        </Buttons>
      </form>
    </Shell>
  )
}

// ============================================
// Goals
// ============================================

type GoalDraft = { id: string; measure: string; goal: string; result: string; note: string; auto: DebriefGoalRow['auto'] }

export function DebriefGoalsDialog({ d, open, onClose }: { d: DebriefPageDTO; open: boolean; onClose: () => void }) {
  const router = useRouter()
  const id = useId()
  const [rows, setRows] = useState<GoalDraft[]>(() => d.goals.map((g) => ({ id: g.id, measure: g.measure, goal: g.goal, result: g.auto ? '' : g.result, note: g.note ?? '', auto: g.auto })))
  const f = useFieldErrors<string>(id)
  const [pending, startTransition] = useTransition()
  const custom = rows.filter((r) => !r.auto).length
  const set = (i: number, patch: Partial<GoalDraft>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)))

  function submit(e: React.FormEvent) {
    e.preventDefault()
    f.setErr(null)
    const badRow = rows.findIndex((r) => !r.auto && !r.measure.trim())
    if (badRow >= 0) return f.fail(`measure-${badRow}`, 'Name what you measured, or remove the row.')
    startTransition(async () => {
      const r = await saveDebriefGoals({
        planId: d.planId,
        goals: rows.map((x) => ({ id: x.id, measure: x.measure.trim(), goal: x.goal.trim(), result: x.auto ? '' : x.result.trim(), note: x.note.trim() || null, auto: x.auto })),
      })
      if (!r.ok) return f.fail(null, r.error)
      router.refresh()
      onClose()
    })
  }

  return (
    <Shell open={open} onClose={onClose} pending={pending} title="Goals vs results" description="Type the goals. The first four results fill themselves from the guest list and the budget.">
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <ol className="flex flex-col gap-4">
          {rows.map((r, i) => (
            <li key={r.id} className="rounded-lg border border-gray-200 p-3">
              <fieldset className="flex flex-col gap-3">
                <legend className="sr-only">Row {i + 1}</legend>
                {r.auto ? (
                  <p className="text-sm font-semibold text-gray-900"><NoBreak>{r.measure}</NoBreak></p>
                ) : (
                  <div>
                    <label htmlFor={`${id}-measure-${i}`} className={label}>
                      What you measured
                    </label>
                    <input
                      {...f.field(`measure-${i}`)}
                      value={r.measure}
                      maxLength={80}
                      onChange={(e) => set(i, { measure: e.target.value })}
                      className={cn(input, f.err?.field === `measure-${i}` && bad)}
                    />
                    <NoBreak>{f.message(`measure-${i}`)}</NoBreak>
                  </div>
                )}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor={`${id}-goal-${i}`} className={label}>
                      Goal
                    </label>
                    <input id={`${id}-goal-${i}`} value={r.goal} maxLength={60} onChange={(e) => set(i, { goal: e.target.value })} className={input} />
                  </div>
                  {!r.auto && (
                    <div>
                      <label htmlFor={`${id}-result-${i}`} className={label}>
                        Result
                      </label>
                      <input id={`${id}-result-${i}`} value={r.result} maxLength={60} onChange={(e) => set(i, { result: e.target.value })} className={input} />
                    </div>
                  )}
                </div>
                <div>
                  <label htmlFor={`${id}-note-${i}`} className={label}>
                    Note
                  </label>
                  <input id={`${id}-note-${i}`} value={r.note} maxLength={200} onChange={(e) => set(i, { note: e.target.value })} className={input} />
                </div>
                {!r.auto && (
                  <button type="button" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} className={cn(kit.quiet, 'self-start text-sm text-red-700 hover:bg-red-50')}>
                    Remove this row
                  </button>
                )}
              </fieldset>
            </li>
          ))}
        </ol>
        <p className="text-xs text-gray-600">
          Numbers compare automatically: ● Met at or above the goal, ◆ Close within 10% below, ▲ Short below that. &quot;Break even&quot; counts as $0.
        </p>
        {custom < MAX_CUSTOM_GOALS && (
          <button
            type="button"
            onClick={() => setRows((rs) => [...rs, { id: `c-${Date.now().toString(36)}`, measure: '', goal: '', result: '', note: '', auto: null }])}
            className={cn(btnSecondary, 'self-start')}
          >
            Add a row
          </button>
        )}
        {f.general()}
        <Buttons pending={pending} onClose={onClose}>
          <button type="submit" disabled={pending} className={btnPrimary}>
            {pending ? 'Saving…' : 'Save goals'}
          </button>
        </Buttons>
      </form>
    </Shell>
  )
}

// ============================================
// A team's form
// ============================================

type AnswerField = 'wentWell' | 'toChange' | 'toKeep' | 'numbersNote'

export function TeamDebriefDialog({
  teamId,
  teamName,
  eventName,
  isLead,
  answer,
  open,
  onClose,
}: {
  teamId: string
  teamName: string
  eventName: string
  isLead: boolean
  answer: TeamAnswer | null
  open: boolean
  onClose: () => void
}) {
  const router = useRouter()
  const id = useId()
  const [v, setV] = useState({ wentWell: answer?.wentWell ?? '', toChange: answer?.toChange ?? '', toKeep: answer?.toKeep ?? '', numbersNote: answer?.numbersNote ?? '' })
  const f = useFieldErrors<AnswerField>(id)
  const [pending, startTransition] = useTransition()
  const sent = Boolean(answer?.submittedAt)

  function save(send: boolean) {
    f.setErr(null)
    if (send || sent) {
      if (!v.wentWell.trim()) return f.fail('wentWell', 'Say what went well.')
      if (!v.toChange.trim()) return f.fail('toChange', 'Say what to change.')
      if (!v.toKeep.trim()) return f.fail('toKeep', 'Say what to keep.')
    }
    startTransition(async () => {
      const r = await saveTeamDebrief({ teamId, wentWell: v.wentWell.trim(), toChange: v.toChange.trim(), toKeep: v.toKeep.trim(), numbersNote: v.numbersNote.trim(), send })
      if (!r.ok) {
        const field: AnswerField | null = /went well/i.test(r.error) ? 'wentWell' : /to change/i.test(r.error) ? 'toChange' : /to keep/i.test(r.error) ? 'toKeep' : null
        return f.fail(field, r.error)
      }
      router.refresh()
      onClose()
    })
  }

  const fields: { key: AnswerField; label: string; hint?: string }[] = [
    { key: 'wentWell', label: 'What went well' },
    { key: 'toChange', label: 'What to change' },
    { key: 'toKeep', label: 'What to keep' },
    { key: 'numbersNote', label: 'A number worth noting (optional)', hint: 'Like "We printed 160 badges; 128 were used".' },
  ]

  return (
    <Shell
      open={open}
      onClose={onClose}
      pending={pending}
      title={`${teamName}: how did ${eventName} go?`}
      description={
        isLead
          ? 'Your answer is the team’s answer. Blame-free: what happened and what to change, not who.'
          : 'Your answer shows under the lead’s, as “Also from the team”. Blame-free: what happened and what to change, not who.'
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          save(true)
        }}
        noValidate
        className="flex flex-col gap-4"
      >
        {fields.map((x) => (
          <div key={x.key}>
            <label htmlFor={`${id}-${x.key}`} className={label}>
              <NoBreak>{x.label}</NoBreak>
            </label>
            <textarea
              {...f.field(x.key, x.hint ? `${id}-${x.key}-hint` : undefined)}
              value={v[x.key]}
              maxLength={ANSWER_MAX}
              rows={x.key === 'numbersNote' ? 2 : 3}
              onChange={(e) => setV((s) => ({ ...s, [x.key]: e.target.value }))}
              className={cn(area, f.err?.field === x.key && bad)}
            />
            {x.hint && (
              <p id={`${id}-${x.key}-hint`} className="mt-1 text-xs text-gray-600">
                <NoBreak>{x.hint}</NoBreak>
              </p>
            )}
            <NoBreak>{f.message(x.key)}</NoBreak>
          </div>
        ))}
        {f.general()}
        <Buttons pending={pending} onClose={onClose}>
          {!sent && (
            <button type="button" disabled={pending} onClick={() => save(false)} className={btnSecondary}>
              Save draft
            </button>
          )}
          <button type="submit" disabled={pending} className={btnPrimary}>
            {pending ? 'Saving…' : sent ? 'Save changes' : 'Send'}
          </button>
        </Buttons>
      </form>
    </Shell>
  )
}

// ============================================
// A lesson
// ============================================

type LessonField = 'text' | 'team' | 'task' | 'offset'
const OFFSETS = [1, 2, 3, 7, 14, 30]

export function LessonDialog({ d, lesson, open, onClose }: { d: DebriefPageDTO; lesson?: DebriefLessonRow; open: boolean; onClose: () => void }) {
  const router = useRouter()
  const id = useId()
  const teams = lesson?.teamId && !d.lessonTeams.some((t) => t.id === lesson.teamId)
    ? [...d.lessonTeams, { id: lesson.teamId, name: lesson.teamName ?? 'Team', leadName: '' }]
    : d.lessonTeams
  const plansWide = d.canEditPlanLevel
  const [text, setText] = useState(lesson?.text ?? '')
  const [kind, setKind] = useState<DebriefLessonKindValue>(lesson?.kind ?? 'TASK_NOTE')
  const [teamId, setTeamId] = useState(lesson?.teamId ?? (plansWide ? '' : teams[0]?.id ?? ''))
  const [taskTitle, setTaskTitle] = useState(lesson?.taskTitle ?? '')
  const [offset, setOffset] = useState(String(lesson?.offsetDays ?? 1))
  const [include, setInclude] = useState(lesson?.includeInTemplate ?? true)
  const f = useFieldErrors<LessonField>(id)
  const [pending, startTransition] = useTransition()
  const locked = Boolean(lesson?.taskId || lesson?.decisionId)
  const tasks = d.taskTitles.filter((t) => !teamId || t.teamId === teamId).sort((a, b) => a.title.localeCompare(b.title))
  const offsets = OFFSETS.includes(Number(offset)) ? OFFSETS : [...OFFSETS, Number(offset)].sort((a, b) => a - b)

  function submit(e: React.FormEvent) {
    e.preventDefault()
    f.setErr(null)
    if (!text.trim()) return f.fail('text', 'Write the lesson.')
    if (kind === 'TASK_NOTE' && !taskTitle) return f.fail('task', 'Pick the task this note belongs to.')
    if (kind === 'NEW_TASK' && !teamId) return f.fail('team', 'Pick the team that will do the task.')
    if (!plansWide && !teamId) return f.fail('team', 'Pick your team.')
    const fields = {
      text: text.trim(),
      kind,
      teamId: teamId || null,
      taskTitle: kind === 'TASK_NOTE' ? taskTitle : null,
      offsetDays: kind === 'NEW_TASK' ? Number(offset) : null,
      includeInTemplate: include,
    }
    startTransition(async () => {
      const r = lesson ? await updateLesson({ lessonId: lesson.id, ...fields }) : await addLesson({ planId: d.planId, ...fields })
      if (!r.ok) {
        const field: LessonField | null = /lesson/i.test(r.error) && /write|characters/i.test(r.error) ? 'text' : /task/i.test(r.error) && kind === 'TASK_NOTE' ? 'task' : /team/i.test(r.error) ? 'team' : /due|day/i.test(r.error) ? 'offset' : null
        return f.fail(field, r.error)
      }
      router.refresh()
      onClose()
    })
  }

  return (
    <Shell open={open} onClose={onClose} pending={pending} title={lesson ? 'Edit lesson' : 'Add a lesson'} description="One thing to do differently next time. Ticked lessons go into the template.">
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <div>
          <label htmlFor={`${id}-text`} className={label}>
            The lesson
          </label>
          <textarea {...f.field('text')} value={text} maxLength={LESSON_MAX} rows={2} onChange={(e) => setText(e.target.value)} className={cn(area, f.err?.field === 'text' && bad)} />
          <NoBreak>{f.message('text')}</NoBreak>
        </div>
        <fieldset>
          <legend className={label}>What it becomes</legend>
          <div className="flex flex-col gap-1">
            {(['TASK_NOTE', 'NEW_TASK', 'DECISION'] as const).map((k) => (
              <label key={k} className="flex min-h-[44px] items-center gap-3 text-sm text-gray-900">
                <input type="radio" name={`${id}-kind`} value={k} checked={kind === k} disabled={locked} onChange={() => setKind(k)} className="h-5 w-5" />
                <span>
                  {LESSON_KIND_LABEL[k]}
                  <span className="text-gray-600">
                    <NoBreak>{k === 'TASK_NOTE' ? ' · a note next to that task in the template' : k === 'NEW_TASK' ? nb(' · a follow-up to do now or next time') : ' · logged with the plan’s decisions'}</NoBreak>
                  </span>
                </span>
              </label>
            ))}
          </div>
          {locked && <p className="mt-1 text-xs text-gray-600">Already a task or a decision, so its kind stays.</p>}
        </fieldset>
        <div>
          <label htmlFor={`${id}-team`} className={label}>
            Team
          </label>
          <select {...f.field('team')} value={teamId} onChange={(e) => { setTeamId(e.target.value); setTaskTitle('') }} className={cn(input, f.err?.field === 'team' && bad)}>
            {plansWide && <option value="">The whole plan</option>}
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <NoBreak>{f.message('team')}</NoBreak>
        </div>
        {kind === 'TASK_NOTE' && (
          <div>
            <label htmlFor={`${id}-task`} className={label}>
              The task it belongs to
            </label>
            <select {...f.field('task')} value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} className={cn(input, f.err?.field === 'task' && bad)}>
              <option value="">Pick a task</option>
              {tasks.map((t) => (
                <option key={`${t.teamId}|${t.title}`} value={t.title}>
                  {t.title}
                </option>
              ))}
            </select>
            <NoBreak>{f.message('task')}</NoBreak>
          </div>
        )}
        {kind === 'NEW_TASK' && (
          <div>
            <label htmlFor={`${id}-offset`} className={label}>
              Due
            </label>
            <select {...f.field('offset', `${id}-offset-hint`)} value={offset} onChange={(e) => setOffset(e.target.value)} className={cn(input, f.err?.field === 'offset' && bad)}>
              {offsets.map((n) => (
                <option key={n} value={String(n)}>
                  {offsetLabel(n)}
                </option>
              ))}
            </select>
            <p id={`${id}-offset-hint`} className="mt-1 text-xs text-gray-600">
              Counted from the event day. &quot;Make it a task now&quot; gives it to the team lead.
            </p>
            <NoBreak>{f.message('offset')}</NoBreak>
          </div>
        )}
        <label className="flex min-h-[44px] items-center gap-3 text-sm text-gray-900">
          <input type="checkbox" checked={include} onChange={(e) => setInclude(e.target.checked)} className="h-5 w-5" />
          Use in template
        </label>
        {f.general()}
        <Buttons pending={pending} onClose={onClose}>
          <button type="submit" disabled={pending} className={btnPrimary}>
            {pending ? 'Saving…' : lesson ? 'Save lesson' : 'Add lesson'}
          </button>
        </Buttons>
      </form>
    </Shell>
  )
}
