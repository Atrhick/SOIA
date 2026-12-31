// Feature names as constants - separate file to avoid "use server" export issues

export const FEATURES = {
  CRM: 'CRM',
  PROJECT_MANAGEMENT: 'PROJECT_MANAGEMENT',
  COLLABORATION: 'COLLABORATION',
  TIME_CLOCK: 'TIME_CLOCK',
  SCHEDULING: 'SCHEDULING',
  KNOWLEDGE_BASE: 'KNOWLEDGE_BASE',
  PROGRAM_PAGES: 'PROGRAM_PAGES',
  RUNNING_COSTS: 'RUNNING_COSTS',
  // Conference and meeting planning. Off on live until the owner has seen it; when on, admins see it
  // and coaches/ambassadors only reach plans they are on (plan membership, not the role toggles).
  EVENT_PLANNING: 'EVENT_PLANNING',
  // Interest assessments (/start/young-adults, /start/coach). Created OFF. Switching it on here never opens them:
  // opening also needs the per-assessment setting and every check in openingProblems (src/lib/interests/server.ts).
  INTERESTS: 'INTERESTS',
} as const

export type FeatureName = (typeof FEATURES)[keyof typeof FEATURES]
