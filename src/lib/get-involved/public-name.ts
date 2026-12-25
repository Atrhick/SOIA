/** Pure. How an under-18 is named to people outside the team: "Robin C." (first name, last initial). Tested. */
export function publicMinorName(firstName: string, lastName: string | null | undefined): string {
  const first = (firstName ?? '').trim()
  const initial = Array.from((lastName ?? '').trim())[0]
  if (!first) return initial ? `${initial.toUpperCase()}.` : 'A NowTransformed ambassador'
  return initial ? `${first} ${initial.toUpperCase()}.` : first
}
