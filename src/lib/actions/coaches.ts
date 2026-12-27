'use server'

import { forgetLogin } from '@/lib/login-status'
import { revalidatePath } from 'next/cache'
import { sendWelcomeInvite } from '@/lib/welcome-invite'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import bcrypt from 'bcryptjs'
import { z } from 'zod'

const createCoachSchema = z.object({
  email: z.string().email('Valid email is required'),
  password: z.string()
    .min(8, 'Password must be at least 8 characters')
    .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
    .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
    .regex(/[0-9]/, 'Password must contain at least one number'),
  firstName: z.string().min(1, 'First name is required'),
  lastName: z.string().min(1, 'Last name is required'),
  phone: z.string().optional(),
  city: z.string().optional(),
  region: z.string().optional(),
  country: z.string().optional(),
  recruiterId: z.string().optional(),
})

const updateCoachSchema = z.object({
  firstName: z.string().min(1, 'First name is required'),
  lastName: z.string().min(1, 'Last name is required'),
  bio: z.string().optional(),
  phone: z.string().optional(),
  city: z.string().optional(),
  region: z.string().optional(),
  country: z.string().optional(),
})

export async function createCoach(formData: FormData) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN' || session.user.isImpersonating) {
    return { error: 'Unauthorized - Admin only' }
  }

  const data = {
    email: formData.get('email') as string,
    password: formData.get('password') as string,
    firstName: formData.get('firstName') as string,
    lastName: formData.get('lastName') as string,
    phone: formData.get('phone') as string || undefined,
    city: formData.get('city') as string || undefined,
    region: formData.get('region') as string || undefined,
    country: formData.get('country') as string || undefined,
    recruiterId: formData.get('recruiterId') as string || undefined,
  }

  const validated = createCoachSchema.safeParse(data)
  if (!validated.success) {
    const issues = validated.error.issues
    return { error: issues[0]?.message || 'Validation failed' }
  }

  // Check if email already exists
  const existingUser = await prisma.user.findUnique({
    where: { email: validated.data.email },
  })

  if (existingUser) {
    return { error: 'A user with this email already exists' }
  }

  try {
    // Hash password
    const hashedPassword = await bcrypt.hash(validated.data.password, 12)

    // Create user and coach profile in transaction
    const result = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: validated.data.email,
          password: hashedPassword,
          role: 'COACH',
          status: 'ACTIVE',
        },
      })

      const coachProfile = await tx.coachProfile.create({
        data: {
          userId: user.id,
          firstName: validated.data.firstName,
          lastName: validated.data.lastName,
          phone: validated.data.phone || null,
          city: validated.data.city || null,
          region: validated.data.region || null,
          country: validated.data.country || null,
          recruiterId: validated.data.recruiterId || null,
          coachStatus: 'ONBOARDING_INCOMPLETE',
        },
      })

      // Create initial business excellence records
      await tx.businessExcellenceCRM.create({
        data: { coachId: coachProfile.id },
      })

      await tx.websiteContentStatus.create({
        data: { coachId: coachProfile.id },
      })

      return { user, coachProfile }
    })

    // Set feature permissions if provided
    const featurePermissionsJson = formData.get('featurePermissions') as string
    if (featurePermissionsJson) {
      try {
        const parsed = JSON.parse(featurePermissionsJson)
        const permissionSchema = z.array(z.object({
          feature: z.string().min(1),
          granted: z.boolean(),
        }))
        const permissions = permissionSchema.safeParse(parsed)
        if (permissions.success && permissions.data.length > 0) {
          await prisma.userFeaturePermission.createMany({
            data: permissions.data.map(p => ({
              userId: result.user.id,
              feature: p.feature,
              granted: p.granted,
            }))
          })
        }
      } catch {
        // Invalid JSON or schema — skip permissions silently
      }
    }

    // Log the action
    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: 'CREATE_COACH',
        entityType: 'Coach',
        entityId: result.coachProfile.id,
        details: `Created coach: ${validated.data.firstName} ${validated.data.lastName} (${validated.data.email})`,
      },
    })

    // Email the new coach a one-time link to set their own password. Runs
    // after the transaction so a mail failure can never roll back the account,
    // and the admin still has the password they typed as a fallback.
    const invite = await sendWelcomeInvite(
      result.user.id,
      validated.data.firstName,
      'coach'
    )

    revalidatePath('/admin/coaches')
    return {
      success: true,
      coachId: result.coachProfile.id,
      userId: result.user.id,
      inviteSent: invite.sent,
      inviteError: invite.error,
    }
  } catch (error) {
    console.error('Error creating coach:', error)
    return { error: 'Failed to create coach' }
  }
}

/**
 * Deletes a coach: their login, profile and everything cascading from it.
 *
 * Programs are NOT destroyed - CoachProgram.coachId is SetNull, so a program
 * survives and returns to unassigned for reassignment to someone else.
 */
export async function deleteCoach(coachId: string) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN' || session.user.isImpersonating) {
    return { error: 'Unauthorized - Admin only' }
  }

  try {
    const coach = await prisma.coachProfile.findUnique({
      where: { id: coachId },
      select: {
        id: true,
        userId: true,
        firstName: true,
        lastName: true,
        user: { select: { email: true } },
        _count: { select: { ambassadors: true, programs: true, crmContacts: true } },
      },
    })
    if (!coach) return { error: 'Coach not found' }

    if (coach.userId === session.user.id) {
      return { error: 'You cannot delete your own account' }
    }

    // Deleting the User cascades to the CoachProfile and everything hanging
    // off it, so this is one statement rather than a manual teardown.
    await prisma.user.delete({ where: { id: coach.userId } })
    forgetLogin(coach.userId)

    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: 'DELETE_COACH',
        entityType: 'Coach',
        entityId: coachId,
        details: `Deleted coach: ${coach.firstName} ${coach.lastName} (${coach.user.email}) - ${coach._count.ambassadors} ambassadors, ${coach._count.crmContacts} contacts removed; ${coach._count.programs} programs unassigned`,
      },
    })

    revalidatePath('/admin/coaches')
    revalidatePath('/admin/users')
    revalidatePath('/admin/programs')
    return { success: true }
  } catch (error) {
    console.error('Error deleting coach:', error)
    return { error: 'Failed to delete coach' }
  }
}

/**
 * What deleting this coach would remove, so the confirmation can be specific
 * rather than a generic "are you sure?".
 */
export async function getCoachDeletionImpact(coachId: string) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    return { error: 'Unauthorized - Admin only' }
  }

  const coach = await prisma.coachProfile.findUnique({
    where: { id: coachId },
    select: {
      firstName: true,
      lastName: true,
      user: { select: { email: true } },
      _count: { select: { ambassadors: true, programs: true, crmContacts: true } },
      programs: { select: { name: true } },
    },
  })
  if (!coach) return { error: 'Coach not found' }

  return {
    impact: {
      name: `${coach.firstName} ${coach.lastName}`,
      email: coach.user.email,
      ambassadors: coach._count.ambassadors,
      contacts: coach._count.crmContacts,
      programs: coach.programs.map((p) => p.name),
    },
  }
}

export async function updateCoach(coachId: string, formData: FormData) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    return { error: 'Unauthorized - Admin only' }
  }

  const data = {
    firstName: formData.get('firstName') as string,
    lastName: formData.get('lastName') as string,
    bio: formData.get('bio') as string || undefined,
    phone: formData.get('phone') as string || undefined,
    city: formData.get('city') as string || undefined,
    region: formData.get('region') as string || undefined,
    country: formData.get('country') as string || undefined,
  }

  const validated = updateCoachSchema.safeParse(data)
  if (!validated.success) {
    const issues = validated.error.issues
    return { error: issues[0]?.message || 'Validation failed' }
  }

  try {
    await prisma.coachProfile.update({
      where: { id: coachId },
      data: {
        firstName: validated.data.firstName,
        lastName: validated.data.lastName,
        bio: validated.data.bio || null,
        phone: validated.data.phone || null,
        city: validated.data.city || null,
        region: validated.data.region || null,
        country: validated.data.country || null,
      },
    })

    revalidatePath('/admin/coaches')
    revalidatePath(`/admin/coaches/${coachId}`)
    return { success: true }
  } catch (error) {
    console.error('Error updating coach:', error)
    return { error: 'Failed to update coach' }
  }
}

export async function updateCoachUserStatus(
  coachId: string,
  status: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED'
) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN' || session.user.isImpersonating) {
    return { error: 'Unauthorized - Admin only' }
  }

  try {
    const coachProfile = await prisma.coachProfile.findUnique({
      where: { id: coachId },
    })

    if (!coachProfile) {
      return { error: 'Coach not found' }
    }

    await prisma.user.update({
      where: { id: coachProfile.userId },
      data: { status },
    })
    forgetLogin(coachProfile.userId)

    // Log the action
    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: 'UPDATE_COACH_STATUS',
        entityType: 'Coach',
        entityId: coachId,
        details: `Updated user status to: ${status}`,
      },
    })

    revalidatePath('/admin/coaches')
    revalidatePath(`/admin/coaches/${coachId}`)
    return { success: true }
  } catch (error) {
    console.error('Error updating coach status:', error)
    return { error: 'Failed to update status' }
  }
}

export async function updateCoachOnboardingStatus(
  coachId: string,
  coachStatus: 'ONBOARDING_INCOMPLETE' | 'ACTIVE_COACH'
) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    return { error: 'Unauthorized - Admin only' }
  }
  // Coach path: this old label never makes anyone Ready, and can't be set to Active without a clear
  // background check on file (QA: no manual route round the check).
  if (coachStatus === 'ACTIVE_COACH') {
    const path = await prisma.coachPath.findUnique({ where: { coachId }, select: { bgStatus: true } })
    if (path?.bgStatus !== 'CLEAR') return { error: 'Record a clear background check first (Coach path card below).' }
  }

  try {
    await prisma.coachProfile.update({
      where: { id: coachId },
      data: { coachStatus },
    })

    // Log the action
    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: 'UPDATE_COACH_ONBOARDING_STATUS',
        entityType: 'Coach',
        entityId: coachId,
        details: `Updated coach status to: ${coachStatus}`,
      },
    })

    revalidatePath('/admin/coaches')
    revalidatePath(`/admin/coaches/${coachId}`)
    return { success: true }
  } catch (error) {
    console.error('Error updating coach status:', error)
    return { error: 'Failed to update status' }
  }
}

export async function updateOnboardingTaskByAdmin(
  coachId: string,
  taskId: string,
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'SUBMITTED' | 'APPROVED'
) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN') {
    return { error: 'Unauthorized - Admin only' }
  }

  try {
    await prisma.coachOnboardingProgress.upsert({
      where: {
        coachId_taskId: { coachId, taskId },
      },
      update: {
        status,
        completedAt: status === 'APPROVED' ? new Date() : null,
      },
      create: {
        coachId,
        taskId,
        status,
        completedAt: status === 'APPROVED' ? new Date() : null,
      },
    })

    // Log the action
    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: 'UPDATE_ONBOARDING_TASK',
        entityType: 'OnboardingProgress',
        entityId: `${coachId}-${taskId}`,
        details: `Updated task ${taskId} to: ${status}`,
      },
    })

    revalidatePath('/admin/coaches')
    revalidatePath(`/admin/coaches/${coachId}`)
    return { success: true }
  } catch (error) {
    console.error('Error updating onboarding task:', error)
    return { error: 'Failed to update task' }
  }
}

export async function resetCoachPassword(coachId: string, newPassword: string) {
  const session = await auth()
  if (!session || session.user.role !== 'ADMIN' || session.user.isImpersonating) {
    return { error: 'Unauthorized - Admin only' }
  }

  if (newPassword.length < 8) {
    return { error: 'Password must be at least 8 characters' }
  }

  try {
    const coachProfile = await prisma.coachProfile.findUnique({
      where: { id: coachId },
    })

    if (!coachProfile) {
      return { error: 'Coach not found' }
    }

    const hashedPassword = await bcrypt.hash(newPassword, 12)

    await prisma.user.update({
      where: { id: coachProfile.userId },
      data: { password: hashedPassword },
    })

    // Log the action
    await prisma.auditLog.create({
      data: {
        userId: session.user.id,
        action: 'RESET_COACH_PASSWORD',
        entityType: 'Coach',
        entityId: coachId,
        details: 'Password was reset by admin',
      },
    })

    return { success: true }
  } catch (error) {
    console.error('Error resetting password:', error)
    return { error: 'Failed to reset password' }
  }
}
