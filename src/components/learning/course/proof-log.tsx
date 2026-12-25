import Link from 'next/link'
import { ArrowLeft, Award, MessageSquare, PenLine } from 'lucide-react'
import type { ProofEntry } from '@/lib/actions/lms/proof'
import { DimensionTag } from './dimension-tag'

const longDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })

/** "Proof I'm becoming": all the learner's proof entries from every week, in course order (week 1 first). */
export function ProofLog({ course, done, todo, basePath }: { course: { id: string; title: string }; done: ProofEntry[]; todo: ProofEntry[]; basePath: string }) {
  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-6">
      <Link href={`${basePath}/${course.id}`} className="inline-flex min-h-[44px] items-center gap-2 text-gray-700 hover:text-gray-900">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {course.title}
      </Link>
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900">
          <Award className="h-6 w-6 text-blue-700" aria-hidden="true" /> Proof I&rsquo;m becoming
        </h1>
        <p className="mt-2 text-gray-700">
          This is a record of things you&rsquo;ve actually done. Each week ends with one piece of proof. Read them together and you can see who you&rsquo;re becoming.
        </p>
      </header>

      {done.length === 0 ? (
        <p className="rounded-xl border bg-white p-6 text-gray-700">
          Nothing here yet. Your first piece of proof comes at the end of week 1. When you write it, it shows up here.
        </p>
      ) : (
        <ol className="space-y-4">
          {done.map((e) => (
            <li key={e.blockId} className="rounded-xl border bg-white p-4 sm:p-5">
              <div className="mb-2 flex flex-wrap items-center gap-2 text-sm text-gray-700">
                <span className="font-medium text-gray-900">{e.weekTitle}</span>
                {e.dimensions.map((d) => (
                  <DimensionTag key={d} name={d} />
                ))}
              </div>
              <h2 className="text-lg font-semibold text-gray-900">{e.title}</h2>
              {e.updatedAt && <p className="text-sm text-gray-600">{longDate(e.updatedAt)}</p>}
              <dl className="mt-3 space-y-3">
                {e.answers.map((a, i) => (
                  <div key={i}>
                    <dt className="text-sm font-medium text-gray-700">{a.label}</dt>
                    <dd className="mt-0.5 whitespace-pre-wrap text-gray-900">{a.answer}</dd>
                  </div>
                ))}
              </dl>
              {e.comments.length > 0 && (
                <div className="mt-3 space-y-2">
                  {e.comments.map((c) => (
                    <div key={c.id} className="rounded-lg border border-amber-200 bg-amber-50 p-3">
                      <p className="flex flex-wrap items-center gap-x-2 text-sm font-semibold text-gray-900">
                        <MessageSquare className="h-4 w-4" aria-hidden="true" /> {c.authorName}
                        <span className="font-normal text-gray-600">{longDate(c.createdAt)}</span>
                      </p>
                      <p className="mt-1 whitespace-pre-wrap text-gray-800">{c.body}</p>
                    </div>
                  ))}
                </div>
              )}
              <Link href={`${basePath}/${course.id}/${e.lessonId}`} className="mt-3 inline-flex min-h-[44px] items-center gap-1.5 text-sm font-medium text-blue-800 underline">
                <PenLine className="h-4 w-4" aria-hidden="true" /> Open the lesson to add to it
              </Link>
            </li>
          ))}
        </ol>
      )}

      {todo.length > 0 && (
        <section className="rounded-xl border bg-gray-50 p-4 sm:p-5">
          <h2 className="mb-2 font-semibold text-gray-900">Still to come</h2>
          <ul className="space-y-1">
            {todo.map((e) => (
              <li key={e.blockId}>
                <Link href={`${basePath}/${course.id}/${e.lessonId}`} className="flex min-h-[44px] flex-col justify-center py-1 text-blue-800">
                  <span className="text-sm text-gray-600">{e.weekTitle}</span>
                  <span className="underline">{e.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
