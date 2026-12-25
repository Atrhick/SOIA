import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { auth } from '@/lib/auth'
import { getQuizInsights } from '@/lib/actions/lms/lesson-quiz'
import { QuizInsights } from '@/components/learning/course/quiz-insights'

/** Coach: how their ambassadors did on each lesson quiz in a course. */
export default async function CoachQuizInsightsPage({ params }: { params: Promise<{ courseId: string }> }) {
  const session = await auth()
  if (!session || session.user.role !== 'COACH') redirect('/login')
  const { courseId } = await params
  const result = await getQuizInsights(courseId)
  return (
    <div className="space-y-6">
      <Link href="/coach/learning/team" className="inline-flex min-h-[44px] items-center gap-2 text-gray-700 hover:text-gray-900">
        <ArrowLeft className="h-4 w-4" /> Course progress
      </Link>
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Quiz results{'course' in result && result.course ? `: ${result.course.title}` : ''}</h1>
        <p className="text-gray-700">What your ambassadors found hard, so you know what to talk about. The quizzes are for remembering, not grading.</p>
      </div>
      {'error' in result ? (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-800">{result.error}</div>
      ) : (
        <QuizInsights insights={result.insights} groupSize={result.groupSize} who="of your ambassadors" />
      )}
    </div>
  )
}
