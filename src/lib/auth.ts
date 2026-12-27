import NextAuth, { CredentialsSignin } from 'next-auth'
import Credentials from 'next-auth/providers/credentials'
import bcrypt from 'bcryptjs'

// A bcrypt hash of a random string, cost 12 like real passwords: compared against when no account matches.
const DUMMY_HASH = '$2b$12$G16d0s5klph39DbVLcd3VeGP4TXZz9lPVcVLxCtveXEAcoUsxHS/O'
import { prisma } from './prisma'
import type { UserRole } from '@prisma/client'
import { loadRoleView } from './role-view'
import { loginLimiter } from './login-rate-limit'
import { consentBlocksSignIn } from './ambassador-consent/core'
import { checkLogin, fallbackView, forgetLogin, type LoginFacts, type LoginOutReason } from './login-status'
import { LOGIN_NOT_SET_UP_CODE, LOGIN_OFF_CODE, LOGIN_OFF_COOKIE } from './login-off'

/** Sign-in refused because a parent hasn't confirmed yet; the login pages show a plain message for this code. */
class ParentConsentPending extends CredentialsSignin {
  code = 'parent_consent'
}

/** Right password, but the login isn't ACTIVE: the login pages say so (QA 2026-12-27). Never told before the password. */
class LoginSwitchedOff extends CredentialsSignin {
  code = LOGIN_OFF_CODE
}

/** Right password and ACTIVE, but no role with the profile it needs: "This login isn't set up yet". */
class LoginNotSetUp extends CredentialsSignin {
  code = LOGIN_NOT_SET_UP_CODE
}

/** What checkLogin needs about a login, read fresh from the database. */
async function loginFacts(userId: string): Promise<LoginFacts | null> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { status: true, role: true, extraRoles: true, coachProfile: { select: { id: true } }, ambassadorProfile: { select: { id: true } } },
  })
  return u ? { status: u.status, role: u.role, extraRoles: u.extraRoles, coachId: u.coachProfile?.id ?? null, ambassadorId: u.ambassadorProfile?.id ?? null } : null
}

/** Leave a note for the sign-in page. Works in route handlers and server actions; a page render can't set cookies. */
async function noteSignedOut(reason: LoginOutReason): Promise<void> {
  try {
    const { cookies } = await import('next/headers')
    cookies().set(LOGIN_OFF_COOKIE, reason === 'NOT_SET_UP' ? 'setup' : 'off', { path: '/', maxAge: 600, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' })
  } catch {
    // ignore: the session still ends
  }
}

declare module 'next-auth' {
  interface User {
    role: UserRole
    ambassadorId?: string
    coachId?: string
  }
  interface Session {
    user: {
      id: string
      email: string
      role: UserRole
      ambassadorId?: string
      coachId?: string
      isImpersonating?: boolean
      originalAdminId?: string
    }
  }
}

declare module '@auth/core/jwt' {
  interface JWT {
    id: string
    role: UserRole
    ambassadorId?: string
    coachId?: string
    isImpersonating?: boolean
    originalAdminId?: string
    impersonatingAt?: number
  }
}

// ─── SEC-4: In-memory login rate limiter ─────────────────────────────────────
// 5 failed attempts per email in 15 minutes -> 15-minute lockout; cleared on a successful sign-in. The map is
// capped and swept (src/lib/login-rate-limit.ts). In a multi-instance deployment, replace with Redis.
const { isRateLimited, recordFailedAttempt, clearAttempts } = loginLimiter

// ─── SEC-5: Impersonation timeout ─────────────────────────────────────────────
const IMPERSONATION_TIMEOUT_MS = 30 * 60 * 1000 // 30 minutes

// ─────────────────────────────────────────────────────────────────────────────

export const { handlers, signIn, signOut, auth } = NextAuth({
  providers: [
    Credentials({
      name: 'credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) {
          return null
        }

        // Phones often capitalise the first letter or autofill a trailing space.
        const typed = String(credentials.email).trim()
        const email = typed.toLowerCase()

        // SEC-4: Check rate limit before hitting the DB
        if (isRateLimited(email)) {
          return null
        }

        const include = {
          ambassadorProfile: { select: { id: true, parentConsent: { select: { givenAt: true, closedAt: true } } } },
          coachProfile: { select: { id: true } },
        } as const
        // Exact match first; otherwise ignore letter case, but only when exactly one account matches.
        let user = await prisma.user.findUnique({ where: { email: typed }, include })
        if (!user) {
          const matches = await prisma.user.findMany({ where: { email: { equals: typed, mode: 'insensitive' } }, include, take: 2 })
          user = matches.length === 1 ? matches[0] : null
        }

        if (!user) {
          // Spend the same time as a real check, so an unknown email can't be told apart by how fast the
          // login answers (QA 2026-12-10).
          await bcrypt.compare(credentials.password as string, DUMMY_HASH)
          recordFailedAttempt(email)
          return null
        }

        if (user.status !== 'ACTIVE') {
          // Same one bcrypt check as any login. Only the right password learns the login is switched off.
          if (!(await bcrypt.compare(credentials.password as string, user.password))) {
            recordFailedAttempt(email)
            return null
          }
          clearAttempts(email)
          throw new LoginSwitchedOff()
        }

        const isPasswordValid = await bcrypt.compare(
          credentials.password as string,
          user.password
        )

        if (!isPasswordValid) {
          recordFailedAttempt(email)
          return null
        }

        // Under-18 accounts from the admin form wait for the parent's email confirmation. Told only after the
        // right password, so a stranger learns nothing about the account.
        if (consentBlocksSignIn(user.ambassadorProfile?.parentConsent)) {
          clearAttempts(email)
          throw new ParentConsentPending()
        }

        // The same role and profile check the session makes (QA 2026-12-27): a coach with no coach profile, or an
        // ambassador whose profile was removed, would otherwise land back on sign-in with no explanation.
        const view = fallbackView({ status: user.status, role: user.role, extraRoles: user.extraRoles, coachId: user.coachProfile?.id ?? null, ambassadorId: user.ambassadorProfile?.id ?? null })
        if (!view) {
          clearAttempts(email)
          throw new LoginNotSetUp()
        }

        // Successful login — clear any previous failed attempts
        clearAttempts(email)
        // A fresh sign-in was just checked: drop any cached "switched off" answer for this login.
        forgetLogin(user.id)

        // Record the sign-in for the admin person page. Never blocks login. ("View as" doesn't come through here.)
        try {
          const now = new Date()
          await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: now, lastSeenAt: now } })
        } catch {
          // ignore: a failed stamp must not stop the sign-in
        }

        // Their highest role that works: the main one unless its profile is missing.
        return {
          id: user.id,
          email: user.email,
          role: view.role,
          ambassadorId: view.ambassadorId,
          coachId: view.coachId,
        }
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user, trigger, session }) {
      if (user) {
        token.id = user.id as string
        token.role = user.role
        token.ambassadorId = user.ambassadorId
        token.coachId = user.coachId
      }

      // SEC-5: Auto-expire impersonation after 30 minutes
      if (token.isImpersonating && token.impersonatingAt) {
        if (Date.now() - token.impersonatingAt > IMPERSONATION_TIMEOUT_MS) {
          token.id = token.originalAdminId!
          token.role = 'ADMIN'
          token.ambassadorId = undefined
          token.coachId = undefined
          token.isImpersonating = false
          token.originalAdminId = undefined
          token.impersonatingAt = undefined
        }
      }

      // Session updates come from the browser, so nothing in `session` is trusted: who may do what, and
      // the role and profile ids that end up in the token, are all checked against the database here.
      if (trigger === 'update' && session) {
        if (session.impersonate) {
          // Only an admin (in the admin view, not already viewing as someone) may view as a coach or ambassador.
          // The target may hold that role as an extra one (an admin who is also a coach); loadRoleView checks
          // they really hold it. The admin view of someone else is never opened.
          const targetId = typeof session.impersonate.id === 'string' ? session.impersonate.id : ''
          const target = token.role === 'ADMIN' && !token.isImpersonating && targetId && targetId !== token.id
            ? await prisma.user.findUnique({ where: { id: targetId }, select: { role: true } })
            : null
          const asked = session.impersonate.role
          const viewRole = asked === 'COACH' || asked === 'AMBASSADOR' ? asked : target?.role
          // A switched-off coach or ambassador can still be looked at by an admin (anyStatus).
          const view = target && (viewRole === 'COACH' || viewRole === 'AMBASSADOR') ? await loadRoleView(targetId, viewRole, { anyStatus: true }) : null
          if (view) {
            token.originalAdminId = token.id
            token.id = view.id
            token.role = view.role
            token.ambassadorId = view.ambassadorId
            token.coachId = view.coachId
            token.isImpersonating = true
            token.impersonatingAt = Date.now() // SEC-5: Record start time
          }
        }
        if (session.stopImpersonating && token.originalAdminId) {
          token.id = token.originalAdminId
          token.role = 'ADMIN'
          token.ambassadorId = undefined
          token.coachId = undefined
          token.isImpersonating = false
          token.originalAdminId = undefined
          token.impersonatingAt = undefined
        }
        // Switch between the roles this login holds (admin, coach, ambassador view).
        if (typeof session.switchRole === 'string' && !token.isImpersonating) {
          const view = await loadRoleView(token.id, session.switchRole)
          if (view) {
            token.role = view.role
            token.ambassadorId = view.ambassadorId
            token.coachId = view.coachId
          }
        }
      }

      // Switched-off, deleted, or a role taken away: checked on every auth() call (cached 60 s per server).
      // A fresh sign-in was just checked by authorize.
      if (!user) {
        const r = await checkLogin(token, loginFacts)
        if (r.off) {
          await noteSignedOut(r.reason)
          return null
        }
        return r.token
      }
      return token
    },
    async session({ session, token }) {
      if (token) {
        session.user.id = token.id
        session.user.role = token.role
        session.user.ambassadorId = token.ambassadorId
        session.user.coachId = token.coachId
        session.user.isImpersonating = token.isImpersonating
        session.user.originalAdminId = token.originalAdminId
      }
      return session
    },
  },
  pages: {
    signIn: '/login',
  },
  session: {
    strategy: 'jwt',
    maxAge: 7 * 24 * 60 * 60, // 7 days
    updateAge: 24 * 60 * 60, // Refresh every 24 hours
  },
})
