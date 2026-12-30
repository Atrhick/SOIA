/**
 * Release C switch (QA 2026-12-30): the three-step ambassador checklist. The undo commit sets it to false: the old
 * five steps show exactly as before, nothing ticks or becomes active by itself, no coach notice or 3-day alert, no
 * counts card. The three new task rows and the new Ambassador columns stay (additive schema), unused. People already
 * made active stay active.
 */
export const RELEASE_C_ON = true
