import { redirect } from 'next/navigation'
import { VISIBLE_LEAD_WHERE } from '@/lib/program-signup-age'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { flattenProgramLeads } from '@/lib/program-leads'
import { BusinessExcellenceClient } from './business-excellence-client'

async function getBusinessExcellenceData(userId: string) {
  const coachProfile = await prisma.coachProfile.findUnique({
    where: { userId },
    include: {
      businessExcellenceCRM: true,
      websiteContentStatus: true,
      outreachTargets: true,
      outreachLogs: {
        where: {
          date: {
            gte: new Date(new Date().setDate(new Date().getDate() - 7)),
          },
        },
        orderBy: { date: 'desc' },
      },
      programs: {
        select: {
          id: true,
          name: true,
          slug: true,
          leads: { where: VISIBLE_LEAD_WHERE, orderBy: { registeredAt: 'desc' } },
        },
      },
    },
  })
  return coachProfile
}

export default async function BusinessExcellencePage() {
  const session = await auth()

  if (!session || session.user.role !== 'COACH') {
    redirect('/login')
  }

  const data = await getBusinessExcellenceData(session.user.id)

  if (!data) {
    redirect('/login')
  }

  // Serialize CRM data
  const crm = data.businessExcellenceCRM
    ? {
        crmActivated: data.businessExcellenceCRM.crmActivated,
        crmSubscriptionActive: data.businessExcellenceCRM.crmSubscriptionActive,
        crmProvider: data.businessExcellenceCRM.crmProvider,
        lastLoginDate: data.businessExcellenceCRM.lastLoginDate?.toISOString() || null,
      }
    : null

  // Serialize website data
  const website = data.websiteContentStatus
    ? {
        logoSubmitted: data.websiteContentStatus.logoSubmitted,
        servicesSubmitted: data.websiteContentStatus.servicesSubmitted,
        productsSubmitted: data.websiteContentStatus.productsSubmitted,
        pricingSubmitted: data.websiteContentStatus.pricingSubmitted,
        targetAudienceSubmitted: data.websiteContentStatus.targetAudienceSubmitted,
        contactSubmitted: data.websiteContentStatus.contactSubmitted,
        aboutSubmitted: data.websiteContentStatus.aboutSubmitted,
        visionMissionSubmitted: data.websiteContentStatus.visionMissionSubmitted,
        bioSubmitted: data.websiteContentStatus.bioSubmitted,
      }
    : null

  // Serialize outreach targets
  const outreachTargets = data.outreachTargets.map((t) => ({
    id: t.id,
    category: t.category,
    period: t.period,
    target: t.target,
  }))

  // Serialize outreach logs
  const outreachLogs = data.outreachLogs.map((l) => ({
    id: l.id,
    date: l.date.toISOString(),
    category: l.category,
    quantity: l.quantity,
    notes: l.notes,
  }))

  // Program leads, flattened across all of this coach's programs, newest first
  const programLeads = flattenProgramLeads(data.programs)

  return (
    <BusinessExcellenceClient
      crm={crm}
      website={website}
      outreachTargets={outreachTargets}
      outreachLogs={outreachLogs}
      programLeads={programLeads}
    />
  )
}
