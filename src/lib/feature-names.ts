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
} as const

export type FeatureName = (typeof FEATURES)[keyof typeof FEATURES]
