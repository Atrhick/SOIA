/**
 * People pickers on event plans (set-up leads, "Decided by", team lead and member, task owner, safeguarding lead,
 * supervisor). Pure, so it is tested without a database. QA decision 2026-12-10 (round 3, N5):
 *
 * - Everyone reads "Name · Role" ("Jordan Ellis · Coach"); no role word = just the name.
 * - More is added only when two or more people share BOTH name and role (case and spacing ignored):
 *   - their email, but only when the viewer may see emails (admins, and FULL viewers on a plan) and only for
 *     adults with an email; an under-18's email is never shown;
 *   - otherwise a number ("Jordan Ellis · Coach · 1", "· 2"). If only one person in the group is left
 *     without an email, they need no number.
 * - Each user id appears once (the first entry wins); the order is kept.
 *
 * The email is only read here to build the label: callers must not send `email` itself to the browser
 * (stripPickerEmail does that), so a viewer who may not see emails never gets one in the page data.
 */
export type PickerPersonInput = {
  id: string
  /** The display name: profile name, or a stand-in ("Admin team", "Team member"). Never an email. */
  name: string
  /** Role words: "Coach", "Admin, Coach". Empty = none. */
  role: string
  /** Read only when the viewer may see emails. */
  email?: string | null
  isMinor?: boolean
}

/** "Name · Role", or just the name when there is no role word. */
export function adultPickerLabel(p: { name: string | null | undefined; role: string }): string {
  return [(p.name ?? '').trim(), p.role.trim()].filter(Boolean).join(' · ')
}

export function pickerPeople<T extends PickerPersonInput>(
  people: readonly T[],
  opts: { showEmails: boolean }
): (T & { label: string })[] {
  const seen = new Set<string>()
  const unique: T[] = []
  for (const p of people) {
    if (seen.has(p.id)) continue
    seen.add(p.id)
    unique.push(p)
  }
  const base = unique.map((p) => adultPickerLabel(p))
  const key = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase()
  const groups = new Map<string, number[]>()
  base.forEach((b, i) => groups.set(key(b), [...(groups.get(key(b)) ?? []), i]))

  const labels = [...base]
  for (const idx of Array.from(groups.values())) {
    if (idx.length < 2) continue
    const emailOf = (i: number) => {
      const p = unique[i]
      const e = (p.email ?? '').trim()
      return opts.showEmails && !p.isMinor && e ? e : ''
    }
    const numbered = idx.filter((i) => !emailOf(i))
    let n = 0
    for (const i of idx) {
      const e = emailOf(i)
      if (e) labels[i] = `${base[i]} · ${e}`
      else if (numbered.length > 1) labels[i] = `${base[i]} · ${++n}`
    }
  }
  return unique.map((p, i) => ({ ...p, label: labels[i] }))
}

/** Drops the email from picker rows before they go to the browser. */
export function stripPickerEmail<T extends { email?: string | null }>(row: T): Omit<T, 'email'> {
  const rest = { ...row }
  delete rest.email
  return rest
}

/** Who may see emails in plan pickers: admins, and FULL viewers (admin, event lead, safeguarding lead, guest-team lead). */
export function pickerShowsEmails(viewer: { isAdmin: boolean; isMinor?: boolean }, access?: string | null): boolean {
  if (viewer.isMinor) return false
  return viewer.isAdmin || access === 'FULL'
}
