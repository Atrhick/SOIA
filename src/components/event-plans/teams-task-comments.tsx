'use client'

import { useCallback, useEffect, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { kit } from '@/components/ui/kit/styles'
import { addPlanTaskComment, getPlanTaskComments } from '@/lib/actions/event-plans'
import type { PlanTaskCommentDTO } from '@/lib/event-plans/comments'
import { cn } from '@/lib/utils'
import { fmtIsoInZone } from './overview-format'
import { NoBreak } from '@/components/ui/no-break'

/**
 * The comment thread on a plan task (getPlanTaskComments + addPlanTaskComment). The same TaskComment rows
 * show in the My tasks panel. Names only; times in the plan's zone.
 */
export function PlanTaskComments({
  taskId,
  zone,
  emptyText = 'No comments yet. Ask a question or hand the work over here, and the owner and team lead get a notice.',
  headingLevel = 'h3',
}: {
  taskId: string
  zone: string
  emptyText?: string
  headingLevel?: 'h3' | 'h4'
}) {
  const router = useRouter()
  const [comments, setComments] = useState<PlanTaskCommentDTO[] | null>(null)
  const [canPost, setCanPost] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [body, setBody] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const load = useCallback(async () => {
    const r = await getPlanTaskComments({ taskId })
    if (!r.ok) {
      setLoadError(r.error)
      return
    }
    setLoadError(null)
    setComments(r.data?.comments ?? [])
    setCanPost(Boolean(r.data?.canPost))
  }, [taskId])

  useEffect(() => {
    void load()
  }, [load])

  const H = headingLevel
  const headingId = `plan-comments-${taskId}`
  return (
    <section aria-labelledby={headingId} className="border-t border-gray-100 pt-3.5">
      <H id={headingId} className="text-[15px] font-semibold text-gray-900">
        Comments {comments ? `· ${comments.length}` : ''}
      </H>
      {loadError ? (
        <p className="mt-2 text-sm text-gray-700">
          Comments on this task are open to its owner, the person who set it, the team lead, the event lead and admins.
        </p>
      ) : comments === null ? (
        <p className="mt-2 text-sm text-gray-600">Loading…</p>
      ) : comments.length === 0 ? (
        <p className="mt-2 text-sm text-gray-600">{emptyText}</p>
      ) : (
        <ul className="mt-2 space-y-2.5">
          {comments.map((c) => (
            <li key={c.id} className={cn('rounded-lg px-3 py-2', c.mine ? 'bg-primary-50' : 'bg-gray-50')}>
              <p className="text-[13px] text-gray-600">
                <span className="font-semibold text-gray-800">{c.authorName}</span> · {fmtIsoInZone(c.createdAt, zone)}
              </p>
              <p className="mt-0.5 whitespace-pre-wrap break-words text-[15px] text-gray-900"><NoBreak>{c.body}</NoBreak></p>
            </li>
          ))}
        </ul>
      )}
      {!loadError && comments !== null && canPost && (
        <form
          className="mt-3 space-y-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!body.trim()) return setError('Write a comment first.')
            setError(null)
            startTransition(async () => {
              const r = await addPlanTaskComment({ taskId, body })
              if (!r.ok) return setError(r.error)
              setBody('')
              await load()
              router.refresh()
            })
          }}
        >
          <label htmlFor={`plan-comment-${taskId}`} className="block text-sm font-semibold text-gray-900">
            Add a comment
          </label>
          <textarea
            id={`plan-comment-${taskId}`}
            rows={3}
            value={body}
            maxLength={2000}
            onChange={(e) => setBody(e.target.value)}
            className={cn(kit.textarea, 'rounded-lg')}
          />
          {error && (
            <p role="alert" className="text-sm text-red-700">
              <NoBreak>{error}</NoBreak>
            </p>
          )}
          <button type="submit" disabled={pending} className={cn(kit.secondary, 'h-11')}>
            {pending ? 'Posting…' : 'Post comment'}
          </button>
        </form>
      )}
    </section>
  )
}
