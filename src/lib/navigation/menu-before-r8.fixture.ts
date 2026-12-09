// The menus as they were before the round 8 revision (git HEAD 73314e7, src/components/dashboard/sidebar.tsx),
// with the top links (Dashboard, This week, Onboarding). Used by menu.test.ts to prove no link was lost
// and every feature flag still applies. Do not edit to make a test pass: it is the record of the old menus.

export interface OldLink {
  href: string
  feature?: string
}

export const OLD_MENUS: Record<'ADMIN' | 'COACH' | 'AMBASSADOR', OldLink[]> = {
  ADMIN: [
    { href: '/admin' },
    // People
    { href: '/admin/prospects' },
    { href: '/admin/discovery-calls' },
    { href: '/admin/one-a-day' },
    { href: '/admin/users' },
    { href: '/admin/coaches' },
    { href: '/admin/ambassadors' },
    { href: '/admin/associates' },
    { href: '/admin/role-settings' },
    { href: '/admin/outreach-settings' },
    { href: '/admin/outreach-templates' },
    { href: '/admin/journey-payments' },
    // Assessments
    { href: '/admin/surveys' },
    // Onboarding & Training
    { href: '/admin/onboarding' },
    { href: '/admin/ambassador-onboarding' },
    { href: '/admin/lms' },
    { href: '/admin/business-ideas' },
    // Content
    { href: '/admin/knowledge-base' },
    { href: '/admin/programs' },
    { href: '/admin/program-pages' },
    { href: '/admin/resource-centers' },
    // Events & Finance
    { href: '/admin/calendars' },
    { href: '/admin/events' },
    { href: '/admin/sponsorship' },
    { href: '/admin/business-excellence' },
    // Communication
    { href: '/admin/support' },
    { href: '/admin/notifications' },
    { href: '/admin/collaboration/channels' },
    { href: '/admin/collaboration/messages' },
    { href: '/admin/collaboration/files' },
    // System
    { href: '/admin/features' },
    { href: '/admin/time' },
    { href: '/admin/tasks' },
    { href: '/admin/my-tasks', feature: 'PROJECT_MANAGEMENT' },
    { href: '/admin/reports' },
    { href: '/admin/running-costs' },
    { href: '/admin/audit-logs' },
    { href: '/admin/settings' },
  ],
  COACH: [
    { href: '/coach' },
    { href: '/coach/onboarding' },
    // People
    { href: '/coach/one-a-day' },
    { href: '/coach/one-a-day/follow-ups' },
    { href: '/coach/one-a-day/playbook' },
    { href: '/coach/one-a-day/results' },
    { href: '/coach/invite-profile' },
    { href: '/coach/my-team' },
    { href: '/coach/discovery-calls' },
    { href: '/coach/ambassadors' },
    { href: '/coach/groups' },
    { href: '/coach/portfolio' },
    // Assessments
    { href: '/coach/surveys' },
    // Business
    { href: '/coach/crm', feature: 'CRM' },
    { href: '/coach/business-excellence' },
    { href: '/coach/programs', feature: 'PROGRAM_PAGES' },
    { href: '/coach/income-goals' },
    // Content
    { href: '/coach/learning' },
    { href: '/coach/learning/team' },
    { href: '/coach/knowledge-base', feature: 'KNOWLEDGE_BASE' },
    // Communication
    { href: '/coach/collaboration/channels', feature: 'COLLABORATION' },
    { href: '/coach/collaboration/messages', feature: 'COLLABORATION' },
    { href: '/coach/collaboration/files', feature: 'COLLABORATION' },
    { href: '/coach/support' },
    // Tools
    { href: '/coach/tasks', feature: 'PROJECT_MANAGEMENT' },
    { href: '/coach/time', feature: 'TIME_CLOCK' },
    { href: '/coach/events' },
    { href: '/coach/sponsorship' },
    { href: '/coach/resource-center' },
  ],
  AMBASSADOR: [
    { href: '/ambassador/this-week' },
    { href: '/ambassador' },
    { href: '/ambassador/onboarding' },
    // Community
    { href: '/ambassador/one-a-day' },
    { href: '/ambassador/one-a-day/follow-ups' },
    { href: '/ambassador/one-a-day/playbook' },
    { href: '/ambassador/one-a-day/results' },
    { href: '/ambassador/invite-profile' },
    { href: '/ambassador/my-team' },
    // Assessments
    { href: '/ambassador/surveys' },
    // Learning
    { href: '/ambassador/learning' },
    { href: '/ambassador/knowledge-base', feature: 'KNOWLEDGE_BASE' },
    { href: '/ambassador/portfolio' },
    // Business
    { href: '/ambassador/business-idea' },
    { href: '/ambassador/programs', feature: 'PROGRAM_PAGES' },
    // Tools
    { href: '/ambassador/tasks', feature: 'PROJECT_MANAGEMENT' },
    { href: '/ambassador/time', feature: 'TIME_CLOCK' },
    { href: '/ambassador/schedule', feature: 'SCHEDULING' },
    { href: '/ambassador/collaboration/channels', feature: 'COLLABORATION' },
    { href: '/ambassador/collaboration/messages', feature: 'COLLABORATION' },
    // Account
    { href: '/ambassador/profile' },
    { href: '/ambassador/support' },
  ],
}
