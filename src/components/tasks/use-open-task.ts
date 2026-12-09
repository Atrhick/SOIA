'use client'

import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { getTaskView } from '@/lib/actions/tasks'
import type { TaskView, TaskWithPerson } from '@/lib/tasks/core'

/**
 * The open task lives in the URL (?task=<id>): Back closes the panel, a refresh keeps it open and the
 * link can be copied. Uses the browser history directly (Next 14 keeps useSearchParams in step), so
 * opening a task doesn't reload the page or lose the scroll place.
 *
 * A task that isn't in the list on screen (a notice link, a task given to someone else, an older one)
 * is fetched on its own, for anyone who may see it.
 */
export function useOpenTask<T extends TaskView>(known: T[]) {
  const params = useSearchParams()
  const openId = params.get('task')
  const pushed = useRef(false)
  const [fetched, setFetched] = useState<TaskWithPerson | null>(null)
  const [missing, setMissing] = useState<string | null>(null)

  const inList = openId ? known.find((t) => t.id === openId) ?? null : null

  useEffect(() => {
    if (!openId || inList || fetched?.id === openId) return
    let cancelled = false
    getTaskView(openId).then((r) => {
      if (cancelled) return
      if ('task' in r && r.task) setFetched(r.task)
      else setMissing(openId)
    })
    return () => {
      cancelled = true
    }
  }, [openId, inList, fetched?.id])

  const open = (id: string) => {
    const url = new URL(window.location.href)
    url.searchParams.set('task', id)
    window.history.pushState(null, '', url)
    pushed.current = true
  }

  const close = () => {
    if (pushed.current) {
      pushed.current = false
      window.history.back()
      return
    }
    const url = new URL(window.location.href)
    url.searchParams.delete('task')
    window.history.replaceState(null, '', url)
  }

  const task: T | TaskWithPerson | null = inList ?? (fetched && fetched.id === openId ? fetched : null)
  return { openId, task, open, close, missing: openId && missing === openId ? 'That task is not available. It may have been archived, or it is not one of yours.' : null }
}
