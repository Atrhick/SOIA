'use server'

import { revalidatePath } from 'next/cache'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { z } from 'zod'

// Schema for profile update
const profileSchema = z.object({
  firstName: z.string().min(1, 'First name is required'),
  lastName: z.string().min(1, 'Last name is required'),
  bio: z.string().optional(),
  phone: z.string().optional(),
  city: z.string().optional(),
  region: z.string().optional(),
  country: z.string().optional(),
})

export async function updateCoachProfile(formData: FormData) {
  const session = await auth()
  if (!session || session.user.role !== 'COACH') {
    return { error: 'Unauthorized' }
  }

  const data = {
    firstName: formData.get('firstName') as string,
    lastName: formData.get('lastName') as string,
    bio: formData.get('bio') as string,
    phone: formData.get('phone') as string,
    city: formData.get('city') as string,
    region: formData.get('region') as string,
    country: formData.get('country') as string,
  }

  const validated = profileSchema.safeParse(data)
  if (!validated.success) {
    const issues = validated.error.issues
    return { error: issues[0]?.message || 'Validation failed' }
  }

  try {
    await prisma.coachProfile.update({
      where: { userId: session.user.id },
      data: validated.data,
    })

    // Mark profile task as completed
    await markTaskProgress(session.user.id, 'complete-coach-profile', 'SUBMITTED')

    revalidatePath('/coach/onboarding')
    return { success: true }
  } catch (error) {
    console.error('Error updating profile:', error)
    return { error: 'Failed to update profile' }
  }
}

export async function uploadProfilePhoto(formData: FormData) {
  const session = await auth()
  if (!session || session.user.role !== 'COACH') {
    return { error: 'Unauthorized' }
  }

  const file = formData.get('photo') as File
  if (!file || file.size === 0) {
    return { error: 'No file provided' }
  }

  // Validate file type
  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp']
  if (!allowedTypes.includes(file.type)) {
    return { error: 'Invalid file type. Please upload a JPEG, PNG, or WebP image.' }
  }

  // Validate file size (max 5MB)
  if (file.size > 5 * 1024 * 1024) {
    return { error: 'File too large. Maximum size is 5MB.' }
  }

  try {
    // In production, you'd upload to S3/Cloudinary. For now, store as base64
    const bytes = await file.arrayBuffer()
    const buffer = Buffer.from(bytes)
    const base64 = `data:${file.type};base64,${buffer.toString('base64')}`

    await prisma.coachProfile.update({
      where: { userId: session.user.id },
      data: { photoUrl: base64 },
    })

    // Mark photo task as completed
    await markTaskProgress(session.user.id, 'upload-profile-photo', 'APPROVED')

    revalidatePath('/coach/onboarding')
    return { success: true }
  } catch (error) {
    console.error('Error uploading photo:', error)
    return { error: 'Failed to upload photo' }
  }
}

// Helper function to mark task progress
async function markTaskProgress(
  userId: string,
  taskId: string,
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'SUBMITTED' | 'APPROVED'
) {
  const coachProfile = await prisma.coachProfile.findUnique({
    where: { userId },
  })

  if (!coachProfile) return

  const task = await prisma.onboardingTask.findFirst({
    where: { id: taskId },
  })

  if (!task) return

  await prisma.coachOnboardingProgress.upsert({
    where: {
      coachId_taskId: {
        coachId: coachProfile.id,
        taskId: task.id,
      },
    },
    update: {
      status,
      completedAt: status === 'APPROVED' ? new Date() : null,
    },
    create: {
      coachId: coachProfile.id,
      taskId: task.id,
      status,
      completedAt: status === 'APPROVED' ? new Date() : null,
    },
  })
}

// Coach path (2026-12-25): coaches no longer tick their own steps. updateOnboardingTask, confirmWorkbookReceived,
// markCourseAsWatched and submitQuizAnswers were removed (any coach could mark any step APPROVED by hand), and so
// was checkAndUpdateCoachStatus (the two-ambassador rule). Ready is decided only by src/lib/coach-path.
