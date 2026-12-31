/**
 * Interest assessments (2026-12-30): one code switch per stage of BUILD-PLAN.md section 11. The undo for a stage
 * is a new commit that turns its switch off; the schema, the tables and (from stage 3) the deletion job stay.
 *
 * Opening to the public needs every stage on (rule 15), so with stages 3 and 4 off nothing can open, whatever the
 * Features page or the admin settings say.
 */
export const INTERESTS_STAGE_1 = true
export const INTERESTS_STAGE_2 = false
export const INTERESTS_STAGE_3 = false
export const INTERESTS_STAGE_4 = false
