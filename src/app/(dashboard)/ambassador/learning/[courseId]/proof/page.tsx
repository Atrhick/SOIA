import { redirect, notFound } from 'next/navigation'
import { auth } from '@/lib/auth'
import { getMyProof } from '@/lib/actions/lms/proof'
import { ProofLog } from '@/components/learning/course/proof-log'

export default async function ProofPage({ params }: { params: Promise<{ courseId: string }> }) {
  const session = await auth()
  if (!session || session.user.role !== 'AMBASSADOR') redirect('/login')
  const { courseId } = await params
  const result = await getMyProof(courseId)
  if ('error' in result || !result.course) notFound()
  return <ProofLog course={result.course} done={result.done} todo={result.todo} basePath="/ambassador/learning" />
}
