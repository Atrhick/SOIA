'use client'

import { useState, type ReactNode } from 'react'
import { useSession } from 'next-auth/react'
import { getMessageRecordForStaff } from '@/lib/actions/collaboration'

type Item = { id: string; deleted?: boolean; edited?: boolean; isEdited?: boolean }
type Record = { author: string; sentAt: string; content: string; deletedAt: string | null; deletedBy: string | null; earlier: { text: string; replacedAt: string; by: string }[] }

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/**
 * A message's text. Deleted: "This message was deleted." for everyone (the server never sends the text).
 * Admins (and admins viewing as someone) get a button on deleted or edited messages to open what it really says
 * and every earlier version; each opening is logged (getMessageRecordForStaff).
 */
export function MessageText({ item, kind, className, children }: { item: Item; kind: 'post' | 'reply'; className?: string; children: ReactNode }) {
  const { data } = useSession()
  const staff = data?.user?.role === 'ADMIN' || !!data?.user?.isImpersonating
  const edited = !item.deleted && (item.edited || item.isEdited)
  const [rec, setRec] = useState<Record | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const open = async () => {
    setBusy(true); setErr('')
    const r = await getMessageRecordForStaff(kind, item.id)
    setBusy(false)
    if ('error' in r && r.error) setErr(r.error)
    else if ('record' in r && r.record) setRec(r.record)
  }
  return (
    <>
      <p className={className}>
        {item.deleted ? <span className="italic text-gray-500" data-deleted-message>This message was deleted.</span> : children}
      </p>
      {staff && (item.deleted || edited) && (
        <div className="mt-1 text-xs">
          {!rec && (
            <button type="button" onClick={open} disabled={busy} className="font-medium text-primary-700 underline disabled:opacity-60" data-staff-record>
              {item.deleted ? 'Staff only: see what it said' : 'Staff only: earlier versions'}
            </button>
          )}
          {err && <p className="text-red-600">{err}</p>}
          {rec && (
            <div className="mt-1 space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-gray-800" data-staff-record-open>
              <p className="font-semibold text-amber-900">Staff only. Opening this is logged.</p>
              <p><span className="font-medium">{rec.author}</span>, {when(rec.sentAt)}{rec.deletedAt ? ` · deleted by ${rec.deletedBy} on ${when(rec.deletedAt)}` : ''}</p>
              <p className="whitespace-pre-wrap break-words">{rec.content}</p>
              {rec.earlier.length > 0 && (
                <div>
                  <p className="font-medium">Earlier versions, oldest first</p>
                  <ol className="list-decimal space-y-1 pl-5">
                    {rec.earlier.map((e, i) => (
                      <li key={i}><span className="whitespace-pre-wrap break-words">{e.text}</span> <span className="text-gray-600">(changed by {e.by}, {when(e.replacedAt)})</span></li>
                    ))}
                  </ol>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </>
  )
}
