/** Words and the cookie for a switched-off login (client-safe). The cookie holds only 'off' or 'setup': it names nobody. */
export const LOGIN_OFF_COOKIE = 'nt-login-off'
export const LOGIN_OFF_CODE = 'switched_off'
export const LOGIN_OFF_MESSAGE = 'This login is switched off. Please get in touch with the team.'
/** Active, right password, but no role with the profile it needs (a coach with no coach profile, a removed ambassador). */
export const LOGIN_NOT_SET_UP_CODE = 'not_set_up'
export const LOGIN_NOT_SET_UP_MESSAGE = "This login isn't set up yet. Please get in touch with the team."
/** Cookie value: why the session ended. */
export type LoginOutNote = 'off' | 'setup'
/** The sign-in error for a signIn() result code, or null. */
export function loginCodeMessage(code: string | undefined | null): string | null {
  return code === LOGIN_OFF_CODE ? LOGIN_OFF_MESSAGE : code === LOGIN_NOT_SET_UP_CODE ? LOGIN_NOT_SET_UP_MESSAGE : null
}

/**
 * Browser only: true once, when this browser was just signed out because its login is switched off.
 * Two session checks can each set the cookie at the same moment, so it is cleared again shortly after, and the tab
 * remembers it has shown the words for the cookie's lifetime (10 minutes).
 */
export function takeLoginOffNotice(): string | null {
  if (typeof document === 'undefined') return null
  const clear = () => { document.cookie = `${LOGIN_OFF_COOKIE}=; Max-Age=0; path=/` }
  const note = document.cookie.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${LOGIN_OFF_COOKIE}=`))?.slice(LOGIN_OFF_COOKIE.length + 1)
  if (note !== 'off' && note !== 'setup') return null
  clear()
  setTimeout(clear, 3000)
  try {
    const shown = Number(sessionStorage.getItem(LOGIN_OFF_COOKIE) || 0)
    if (Date.now() - shown < 600_000) return null
    sessionStorage.setItem(LOGIN_OFF_COOKIE, String(Date.now()))
  } catch {
    // no storage: show it
  }
  return note === 'setup' ? LOGIN_NOT_SET_UP_MESSAGE : LOGIN_OFF_MESSAGE
}
