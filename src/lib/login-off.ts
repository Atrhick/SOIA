/** Words and the cookie for a switched-off login (client-safe). The cookie holds only "1": it names nobody. */
export const LOGIN_OFF_COOKIE = 'nt-login-off'
export const LOGIN_OFF_CODE = 'switched_off'
export const LOGIN_OFF_MESSAGE = 'This login is switched off. Please get in touch with the team.'

/**
 * Browser only: true once, when this browser was just signed out because its login is switched off.
 * Two session checks can each set the cookie at the same moment, so it is cleared again shortly after, and the tab
 * remembers it has shown the words for the cookie's lifetime (10 minutes).
 */
export function takeLoginOffNotice(): boolean {
  if (typeof document === 'undefined') return false
  const clear = () => { document.cookie = `${LOGIN_OFF_COOKIE}=; Max-Age=0; path=/` }
  const on = document.cookie.split(';').some((c) => c.trim() === `${LOGIN_OFF_COOKIE}=1`)
  if (!on) return false
  clear()
  setTimeout(clear, 3000)
  try {
    const shown = Number(sessionStorage.getItem(LOGIN_OFF_COOKIE) || 0)
    if (Date.now() - shown < 600_000) return false
    sessionStorage.setItem(LOGIN_OFF_COOKIE, String(Date.now()))
  } catch {
    // no storage: show it
  }
  return true
}
