'use server'

import { forgetLogin } from '@/lib/login-status'
import { emailParentLink, openConsentRequest } from '@/lib/ambassador-consent/server'
import { isMinor } from '@/lib/messaging/guardians'
import { ageCrossing, ageCrossingQuestion, approvalAgeRefusal, validYmd } from '@/lib/ambassador-age/core'
import { refuseIfPaused } from '@/lib/coach-path/paused'
import { approvalBlocked } from '@/lib/ambassador-consent/core'
import { revalidatePath } from 'next/cache'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { newAmbassadorRefusal } from '@/lib/coach-path/server'

const ambassadorSchema = z.object({
  firstName: z.string().min(1, 'First name is required'),
  lastName: z.string().min(1, 'Last name is required'),
  email: z.string().email().optional().or(z.literal('')),
  phone: z.string().optional(),
  region: z.string().optional(),
  notes: z.string().optional(),
})

export async function createAmbassador(formData: FormData) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session || session.user.role !== 'COACH') {
    return { error: 'Unauthorized' }
  }

  const coachProfile = await prisma.coachProfile.findUnique({
    where: { userId: session.user.id },
  })

  if (!coachProfile) {
    return { error: 'Coach profile not found' }
  }
  // Coach path: only a Ready coach takes a new ambassador.
  const refusal = await newAmbassadorRefusal(coachProfile.id, false)
  if (refusal) return { error: refusal }

  const data = {
    firstName: formData.get('firstName') as string,
    lastName: formData.get('lastName') as string,
    email: formData.get('email') as string || undefined,
    phone: formData.get('phone') as string || undefined,
    region: formData.get('region') as string || undefined,
    notes: formData.get('notes') as string || undefined,
  }

  const validated = ambassadorSchema.safeParse(data)
  if (!validated.success) {
    const issues = validated.error.issues
    return { error: issues[0]?.message || 'Validation failed' }
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const ambassador = await tx.ambassador.create({
        data: {
          coachId: coachProfile.id,
          firstName: validated.data.firstName,
          lastName: validated.data.lastName,
          email: validated.data.email || null,
          phone: validated.data.phone || null,
          region: validated.data.region || null,
          notes: validated.data.notes || null,
          status: 'PENDING',
          assessmentStatus: 'NOT_SUBMITTED',
        },
      })

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: 'CREATE_AMBASSADOR',
          entityType: 'Ambassador',
          entityId: ambassador.id,
          details: `Created ambassador: ${validated.data.firstName} ${validated.data.lastName}`,
        },
      })

      return ambassador
    })

    revalidatePath('/coach/ambassadors')
    return { success: true, ambassadorId: result.id }
  } catch (error) {
    console.error('Error creating ambassador:', error)
    return { error: 'Failed to create ambassador' }
  }
}

export async function updateAmbassador(ambassadorId: string, formData: FormData) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session || session.user.role !== 'COACH') {
    return { error: 'Unauthorized' }
  }

  const coachProfile = await prisma.coachProfile.findUnique({
    where: { userId: session.user.id },
  })

  if (!coachProfile) {
    return { error: 'Coach profile not found' }
  }

  // Verify ambassador belongs to this coach
  const ambassador = await prisma.ambassador.findFirst({
    where: { id: ambassadorId, coachId: coachProfile.id },
  })

  if (!ambassador) {
    return { error: 'Ambassador not found' }
  }

  const data = {
    firstName: formData.get('firstName') as string,
    lastName: formData.get('lastName') as string,
    email: formData.get('email') as string || undefined,
    phone: formData.get('phone') as string || undefined,
    region: formData.get('region') as string || undefined,
    notes: formData.get('notes') as string || undefined,
  }

  const validated = ambassadorSchema.safeParse(data)
  if (!validated.success) {
    const issues = validated.error.issues
    return { error: issues[0]?.message || 'Validation failed' }
  }

  try {
    await prisma.ambassador.update({
      where: { id: ambassadorId },
      data: {
        firstName: validated.data.firstName,
        lastName: validated.data.lastName,
        email: validated.data.email || null,
        phone: validated.data.phone || null,
        region: validated.data.region || null,
        notes: validated.data.notes || null,
      },
    })

    revalidatePath('/coach/ambassadors')
    revalidatePath(`/coach/ambassadors/${ambassadorId}`)
    return { success: true }
  } catch (error) {
    console.error('Error updating ambassador:', error)
    return { error: 'Failed to update ambassador' }
  }
}

export async function deleteAmbassador(ambassadorId: string) {
  { const paused = await refuseIfPaused(); if (paused) return { error: paused } } // Pause (Release 3)
  const session = await auth()
  if (!session || session.user.role !== 'COACH') {
    return { error: 'Unauthorized' }
  }

  const coachProfile = await prisma.coachProfile.findUnique({
    where: { userId: session.user.id },
  })

  if (!coachProfile) {
    return { error: 'Coach profile not found' }
  }

  // Verify ambassador belongs to this coach
  const ambassador = await prisma.ambassador.findFirst({
    where: { id: ambassadorId, coachId: coachProfile.id },
  })

  if (!ambassador) {
    return { error: 'Ambassador not found' }
  }

  try {
    await prisma.$transaction(async (tx) => {
      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: 'DELETE_AMBASSADOR',
          entityType: 'Ambassador',
          entityId: ambassadorId,
          details: `Deleted ambassador: ${ambassador.firstName} ${ambassador.lastName}`,
        },
      })

      await tx.ambassador.delete({
        where: { id: ambassadorId },
      })
    })

    revalidatePath('/coach/ambassadors')
    return { success: true }
  } catch (error) {
    console.error('Error deleting ambassador:', error)
    return { error: 'Failed to delete ambassador' }
  }
}

// Admin actions for status management
export async function updateAmbassadorStatus(
  ambassadorId: string,
  status: 'PENDING' | 'APPROVED' | 'INACTIVE' | 'COMPLETED' | 'ON_HOLD'
) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    return { error: 'Unauthorized - Admin only' }
  }

  if (status === 'APPROVED') {
    const a = await prisma.ambassador.findUnique({
      where: { id: ambassadorId },
      select: {
        firstName: true, dateOfBirth: true, parentalConsentGiven: true,
        parentConsent: { select: { givenAt: true, declinedAt: true } },
        user: { select: { journeyProspect: { select: { ageRange: true } } } },
      },
    })
    if (!a) return { error: 'Ambassador not found' }
    const blocked = approvalBlocked(a.parentConsent, a.firstName || 'This ambassador')
    if (blocked) return { error: blocked }
    // Age (QA 2026-12-27): nobody is approved without a known age, and an under-18 only once a parent has agreed.
    // A Get Involved age band counts as a known age (under 18 there means the parent already agreed on the way in).
    const ageRefusal = approvalAgeRefusal(
      { dateOfBirth: a.dateOfBirth, ageBand: a.user?.journeyProspect?.ageRange ?? null, parentAgreed: a.parentalConsentGiven || !!a.parentConsent?.givenAt },
      a.firstName || 'This ambassador',
    )
    if (ageRefusal) return { error: ageRefusal }
  }

  try {
    await prisma.$transaction(async (tx) => {
      await tx.ambassador.update({
        where: { id: ambassadorId },
        data: { status },
      })

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: 'UPDATE_AMBASSADOR_STATUS',
          entityType: 'Ambassador',
          entityId: ambassadorId,
          details: `Updated status to: ${status}`,
        },
      })
    })

    revalidatePath('/admin/ambassadors')
    revalidatePath('/coach/ambassadors')
    return { success: true }
  } catch (error) {
    console.error('Error updating ambassador status:', error)
    return { error: 'Failed to update status' }
  }
}

// Admin edit of an ambassador's details. Unlike the coach-side
// `updateAmbassador`, this can reach any ambassador, reassign the coach, and
// keeps the login email (User.email) in step with the profile email.
const adminAmbassadorSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required'),
  lastName: z.string().trim().min(1, 'Last name is required'),
  email: z.string().trim().email('Enter a valid email').optional().or(z.literal('')),
  phone: z.string().trim().optional(),
  phoneCountryCode: z.string().trim().optional(),
  dateOfBirth: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date of birth')
    .optional()
    .or(z.literal('')),
  region: z.string().trim().optional(),
  address1: z.string().trim().optional(),
  address2: z.string().trim().optional(),
  city: z.string().trim().optional(),
  state: z.string().trim().optional(),
  postalCode: z.string().trim().optional(),
  country: z.string().trim().optional(),
  notes: z.string().trim().optional(),
  coachId: z.string().min(1, 'Coach is required'),
  // Needed only when an edit makes them under 18 and no parent is on file (QA 2026-12-27).
  parentFirstName: z.string().trim().max(100).optional(),
  parentLastName: z.string().trim().max(100).optional(),
  parentEmail: z.string().trim().email("Enter the parent's email").optional().or(z.literal('')),
  parentPhone: z.string().trim().max(40).optional(),
  parentRelationship: z.string().trim().max(60).optional(),
  /** '1' once the admin has confirmed a change across 18. */
  confirmAgeChange: z.string().optional(),
})

export async function adminUpdateAmbassador(ambassadorId: string, formData: FormData) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    return { error: 'Unauthorized - Admin only' }
  }
  if (session.user.isImpersonating) {
    return { error: 'Stop impersonating before editing ambassadors' }
  }

  const field = (name: string) => (formData.get(name) as string | null) ?? undefined
  const validated = adminAmbassadorSchema.safeParse({
    firstName: field('firstName'),
    lastName: field('lastName'),
    email: field('email'),
    phone: field('phone'),
    phoneCountryCode: field('phoneCountryCode'),
    dateOfBirth: field('dateOfBirth'),
    region: field('region'),
    address1: field('address1'),
    address2: field('address2'),
    city: field('city'),
    state: field('state'),
    postalCode: field('postalCode'),
    country: field('country'),
    notes: field('notes'),
    coachId: field('coachId'),
    parentFirstName: field('parentFirstName'),
    parentLastName: field('parentLastName'),
    parentEmail: field('parentEmail'),
    parentPhone: field('parentPhone'),
    parentRelationship: field('parentRelationship'),
    confirmAgeChange: field('confirmAgeChange'),
  })
  if (!validated.success) {
    return { error: validated.error.issues[0]?.message || 'Validation failed' }
  }
  const data = validated.data

  const ambassador = await prisma.ambassador.findUnique({
    where: { id: ambassadorId },
    include: { user: { select: { id: true, email: true } }, parentConsent: { select: { givenAt: true } } },
  })
  if (!ambassador) {
    return { error: 'Ambassador not found' }
  }

  const email = data.email || null
  // An ambassador with a login must keep an email, or they can't sign in.
  if (ambassador.user && !email) {
    return { error: 'This ambassador signs in with their email, so it cannot be blank' }
  }

  // An empty field never clears a stored date of birth (QA 2026-12-27): that could turn an under-18 into an adult.
  let dateOfBirth: Date | null = ambassador.dateOfBirth
  const ymd = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null)
  if (data.dateOfBirth && data.dateOfBirth !== ymd(ambassador.dateOfBirth)) {
    if (!validYmd(data.dateOfBirth)) return { error: 'Enter a valid date of birth' }
    dateOfBirth = new Date(`${data.dateOfBirth}T12:00:00.000Z`)
    if (dateOfBirth > new Date()) return { error: 'Enter a valid date of birth' }
  }

  // Moving across 18 either way needs the admin to confirm, and is audited with both dates. Moving to under 18 needs
  // the parent's details and starts the parent consent; until the parent agrees they're treated as under 18.
  const dobChanged = ymd(dateOfBirth) !== ymd(ambassador.dateOfBirth)
  const crossing = dobChanged && dateOfBirth ? ageCrossing(isMinor({ ...ambassador, userId: ambassador.userId ?? "" }), dateOfBirth) : null
  const name = data.firstName || ambassador.firstName
  const parentOnFile = !!ambassador.parentEmail?.trim()
  const newParent = crossing === 'TO_MINOR' && !parentOnFile
  if (newParent) {
    if (!data.parentFirstName || !data.parentEmail || !data.parentRelationship) {
      return { error: `${name} would be under 18, so add their parent's first name, email and relationship, then save again.`, needParent: true }
    }
    if (data.parentEmail.toLowerCase() === (data.email || ambassador.email || '').toLowerCase()) {
      return { error: "The parent's email must be different from the ambassador's.", needParent: true }
    }
  }
  const startConsent = crossing === 'TO_MINOR' && !ambassador.parentConsent?.givenAt
  if (crossing && data.confirmAgeChange !== '1') {
    return { error: ageCrossingQuestion(name, crossing, ymd(ambassador.dateOfBirth), ymd(dateOfBirth)!), confirmAge: crossing }
  }

  if (data.coachId !== ambassador.coachId) {
    const coach = await prisma.coachProfile.findUnique({ where: { id: data.coachId } })
    if (!coach) {
      return { error: 'Selected coach not found' }
    }
    // Coach path: moving an ambassador to another coach is a new match, so that coach must be Ready.
    const refusal = await newAmbassadorRefusal(data.coachId, true)
    if (refusal) return { error: refusal }
  }

  const loginEmailChanges = !!ambassador.user && email !== ambassador.user.email
  if (loginEmailChanges && email) {
    const taken = await prisma.user.findFirst({
      where: {
        email: { equals: email, mode: 'insensitive' },
        id: { not: ambassador.user!.id },
      },
      select: { id: true },
    })
    if (taken) {
      return { error: 'Another account already uses that email' }
    }
  }

  const updates = {
    firstName: data.firstName,
    lastName: data.lastName,
    email,
    phone: data.phone || null,
    phoneCountryCode: data.phoneCountryCode || null,
    dateOfBirth,
    region: data.region || null,
    address1: data.address1 || null,
    address2: data.address2 || null,
    city: data.city || null,
    state: data.state || null,
    postalCode: data.postalCode || null,
    country: data.country || null,
    notes: data.notes || null,
    coachId: data.coachId,
    ...(newParent
      ? { parentFirstName: data.parentFirstName!, parentLastName: data.parentLastName || null, parentEmail: data.parentEmail!.toLowerCase(), parentPhone: data.parentPhone || null, parentRelationship: data.parentRelationship! }
      : {}),
    ...(startConsent ? { parentalConsentGiven: false, parentalConsentDate: null } : {}),
  }

  // Record which fields changed (names only, so the audit log holds no PII).
  const changed = (Object.keys(updates) as (keyof typeof updates)[]).filter((key) => {
    const before = ambassador[key]
    const after = updates[key]
    if (before instanceof Date || after instanceof Date) {
      return (before as Date | null)?.getTime() !== (after as Date | null)?.getTime()
    }
    return (before ?? null) !== (after ?? null)
  })
  if (changed.length === 0) {
    return { success: true }
  }

  try {
    let consentToken: string | null = null
    await prisma.$transaction(async (tx) => {
      await tx.ambassador.update({ where: { id: ambassadorId }, data: updates })
      if (crossing) {
        await tx.auditLog.create({
          data: {
            userId: session.user.id, action: 'AMBASSADOR_AGE_CHANGED', entityType: 'Ambassador', entityId: ambassadorId,
            details: JSON.stringify({ direction: crossing, from: ymd(ambassador.dateOfBirth), to: ymd(dateOfBirth), consentStarted: startConsent }),
          },
        })
      }
      if (startConsent) consentToken = await openConsentRequest(tx, ambassadorId)

      if (loginEmailChanges && email) {
        await tx.user.update({ where: { id: ambassador.user!.id }, data: { email } })
      }

      await tx.auditLog.create({
        data: {
          userId: session.user.id,
          action: 'ADMIN_UPDATE_AMBASSADOR',
          entityType: 'Ambassador',
          entityId: ambassadorId,
          details: `Updated: ${changed.join(', ')}${loginEmailChanges ? ' (login email changed)' : ''}`,
        },
      })
    })

    if (consentToken) {
      const mail = await emailParentLink(ambassadorId, consentToken)
      forgetLogin(ambassador.userId ?? '')
      revalidatePath('/admin/ambassadors')
      return { success: true, message: mail.sent ? `Saved. We emailed ${mail.to} to ask them to agree. ${name} can sign in again once they do.` : `Saved, but the email to the parent didn't send. Use Send again on the ambassador list.` }
    }

    revalidatePath('/admin/ambassadors')
    revalidatePath('/coach/ambassadors')
    revalidatePath(`/coach/ambassadors/${ambassadorId}`)
    return { success: true }
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return { error: 'Another account already uses that email' }
    }
    console.error('Error updating ambassador (admin):', error)
    return { error: 'Failed to update ambassador' }
  }
}
