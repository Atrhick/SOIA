import { notFound, redirect } from 'next/navigation'
import { auth } from '@/lib/auth'

/**
 * Any /ambassador/... path that matches no page. Without this, Next shows its 404 before any layout runs, so a
 * signed-out visitor or someone in another role got "not found" instead of the sign-in page or their own home.
 * The dashboard layout above sends signed-out visitors to /login; here another role goes home (as the
 * ambassador layout does) and only a ambassador gets the 404. This sits in its own route group, outside the ambassador
 * loading.tsx, so the redirect and the 404 are real responses (a loading.tsx streams a 200 first).
 */
export default async function UnknownPage() {
  const session = await auth()
  if (!session?.user) redirect('/login')
  if (session.user.role !== 'AMBASSADOR') redirect('/')
  notFound()
}
