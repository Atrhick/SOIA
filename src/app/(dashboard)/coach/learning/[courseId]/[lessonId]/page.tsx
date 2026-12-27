import { redirect, notFound } from 'next/navigation'
import { auth } from '@/lib/auth'
import { getLessonContent } from '@/lib/actions/lms/enrollment'
import { loadLessonAudioView } from '@/lib/lessons/audio-view'
import { LessonViewerClient } from './lesson-viewer-client'
import { loadAnswerLearner } from '@/lib/lms/server'
import { coachReadyCourseId } from '@/lib/coach-path/coach-ready'
import { COACH_READY_QUIZ_DONE, COACH_WHO_SEES } from '@/lib/coach-path/boxes'

interface PageProps {
  params: Promise<{ courseId: string; lessonId: string }>
}

export default async function LessonViewerPage({ params }: PageProps) {
  const session = await auth()

  if (!session || session.user.role !== 'COACH') {
    redirect('/login')
  }

  const { courseId, lessonId } = await params
  const result = await getLessonContent(lessonId)

  // Not joined yet, or a week that has not opened: the course page explains why.
  if (result.error === 'Locked' || result.error === 'Not enrolled in this course') {
    redirect(`/coach/learning/${courseId}`)
  }
  if (result.error || !result.lesson) {
    notFound()
  }

  // Verify the lesson belongs to the course
  if (result.lesson.courseId !== courseId) {
    notFound()
  }

  const [audioView, learner, coachReadyId] = await Promise.all([loadLessonAudioView(lessonId, session.user.id), loadAnswerLearner(session.user.id), coachReadyCourseId()])
  // A coach's answers: only they and admins can read them (canReadAnswers), unless this login also has a coach
  // through an ambassador profile. The Coach Ready course needs every question right (coach path).
  const notes = { whoSees: learner.coachUserId ? undefined : COACH_WHO_SEES, quizDone: coachReadyId === courseId ? COACH_READY_QUIZ_DONE : undefined }

  return (
    <LessonViewerClient
      lesson={result.lesson}
      progress={result.progress}
      navigation={result.navigation}
      audio={audioView.audio}
      listen={audioView.listen}
      listenerId={session.user.id}
      curriculum={result.curriculum}
      exercises={result.exercises}
      quizzes={result.quizzes}
      readOnly={result.readOnly}
      notes={notes}
    />
  )
}
