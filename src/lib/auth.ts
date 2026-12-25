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

/** Sign-in refused because a parent hasn't confirmed yet; the login pages show a plain message for this code. */
class ParentConsentPending extends CredentialsSignin {
  code = 'parent_consent'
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
          ambassadorProfile: { select: { id: true, parentConsent: { select: { givenAt: true } } } },
          coachProfile: { select: { id: true } },
        } as const
        // Exact match first; otherwise ignore letter case, but only when exactly one account matches.
        let user = await prisma.user.findUnique({ where: { email: typed }, include })
        if (!user) {
          const matches = await prisma.user.findMany({ where: { email: { equals: typed, mode: 'insensitive' } }, include, take: 2 })
          user = matches.length === 1 ? matches[0] : null
        }

        if (!user || user.status !== 'ACTIVE') {
          // Spend the same time as a real check, so an unknown or inactive email can't be told apart by how
          // fast the login answers (QA 2026-12-10).
          await bcrypt.compare(credentials.password as string, DUMMY_HASH)
          recordFailedAttempt(email)
          return null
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

        // Successful login — clear any previous failed attempts
        clearAttempts(email)

        // Record the sign-in for the admin person page. Never blocks login. ("View as" doesn't come through here.)
        try {
          const now = new Date()
          await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: now, lastSeenAt: now } })
        } catch {
          // ignore: a failed stamp must not stop the sign-in
        }

        return {
          id: user.id,
          email: user.email,
          role: user.role,
          ambassadorId: user.ambassadorProfile?.id,
          coachId: user.coachProfile?.id,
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
          const view = target && (viewRole === 'COACH' || viewRole === 'AMBASSADOR') ? await loadRoleView(targetId, viewRole) : null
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
