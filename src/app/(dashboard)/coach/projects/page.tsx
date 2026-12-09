import { redirect } from 'next/navigation'

// Projects was replaced by My tasks; old links and bookmarks land there.
export default function CoachProjectsPage() {
  redirect('/coach/tasks')
}
