/**
 * Coach path (2026-12-25): coaches no longer tick their own steps, so this used to be a "Confirm" button
 * and is now a short note. Staff record the steps that count (Admin > Coach path).
 */
export function OnboardingTaskButton(_props: { taskId: string; taskLabel: string }) {
  return <span className="text-sm text-gray-600">Our team ticks this one</span>
}
