'use client'

import { useState, useEffect, useMemo } from 'react'
import Link from 'next/link'
import { personPath } from '@/lib/people/hub-core'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { PhoneInput } from '@/components/ui/phone-input'
import { PasswordInput } from '@/components/ui/password-input'
import { DateOfBirthInput } from '@/components/ui/date-of-birth-input'
import { AddressInput, type AddressData } from '@/components/ui/address-input'
import { updateAmbassadorStatus } from '@/lib/actions/ambassadors'
import { useRouter } from 'next/navigation'
import { createAmbassadorAccount } from '@/lib/actions/ambassador-auth'
import { resendParentConsent } from '@/lib/actions/ambassador-consent'
import { Check, X, Users, Plus, AlertTriangle, Pencil } from 'lucide-react'
import { EditAmbassadorDialog } from './edit-ambassador-dialog'
import type { Prisma } from '@prisma/client'

// Mirrors the query in ./page.tsx exactly: only a safe subset of `coach.user`
// is selected (never the password hash), so derive the type from the query
// shape instead of the full User model.
type AmbassadorWithCoach = Prisma.AmbassadorGetPayload<{
  include: {
    coach: {
      include: {
        user: { select: { id: true; email: true; status: true } }
      }
    }
  }
}>

interface Coach {
  id: string
  name: string
  email: string
}

interface FeatureConfig {
  id: string
  feature: string
  isEnabled: boolean
  enabledForCoaches: boolean
  enabledForAmbassadors: boolean
}

const FEATURE_INFO: Record<string, { label: string; description: string }> = {
  CRM: { label: 'CRM', description: 'Manage contacts, deals, and sales pipeline' },
  PROJECT_MANAGEMENT: { label: 'Project Management', description: 'Create and track projects and tasks' },
  COLLABORATION: { label: 'Collaboration', description: 'Team discussions and document sharing' },
  TIME_CLOCK: { label: 'Time Clock', description: 'Start/stop timer and timesheets' },
  SCHEDULING: { label: 'Scheduling', description: 'Calendar events and appointments' },
  KNOWLEDGE_BASE: { label: 'Knowledge Base', description: 'Articles and documentation' },
}

const statusVariants = {
  PENDING: 'warning',
  APPROVED: 'success',
  INACTIVE: 'secondary',
  COMPLETED: 'default',
  ON_HOLD: 'destructive',
} as const

const statusOptions = [
  { value: 'PENDING', label: 'Pending', color: 'yellow' },
  { value: 'APPROVED', label: 'Approved', color: 'green' },
  { value: 'INACTIVE', label: 'Inactive', color: 'gray' },
  { value: 'COMPLETED', label: 'Completed', color: 'blue' },
  { value: 'ON_HOLD', label: 'On Hold', color: 'red' },
] as const

interface AdminAmbassadorTableProps {
  ambassadors: AmbassadorWithCoach[]
  coaches: Coach[]
  features: FeatureConfig[]
  /** Shown when the list is empty (e.g. a search found no one). */
  emptyText?: string
  /** Parent consent by ambassador id, only for under-18s made with this form since 2026-12-25. */
  consents?: Record<string, { state: 'WAITING' | 'EXPIRED' | 'GIVEN' | 'DECLINED' | 'CLOSED'; label: string; noOn: string | null }>
}

function calculateAgeFromDate(dateString: string): number | null {
  if (!dateString) return null
  const today = new Date()
  const birthDate = new Date(dateString)
  let age = today.getFullYear() - birthDate.getFullYear()
  const monthDiff = today.getMonth() - birthDate.getMonth()
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
    age--
  }
  return age
}

export function AdminAmbassadorTable({ ambassadors, coaches, features, emptyText, consents = {} }: AdminAmbassadorTableProps) {
  const router = useRouter()
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'warn' } | null>(null)
  const [resendingId, setResendingId] = useState<string | null>(null)
  const [askAgainId, setAskAgainId] = useState<string | null>(null)

  const sendAgain = async (id: string, name: string, askAgainAfterNo = false) => {
    setAskAgainId(null)
    setResendingId(id)
    const r = await resendParentConsent(id, { askAgainAfterNo })
    setResendingId(null)
    if ('error' in r) setNotice({ text: r.error, tone: 'warn' })
    else if (r.emailed) setNotice({ text: `A new link was emailed to ${name}'s parent${r.to ? ` (${r.to})` : ''}. The old link no longer works.`, tone: 'ok' })
    else setNotice({ text: `The new link couldn't be emailed to ${name}'s parent. Check the parent's email address and try again.`, tone: 'warn' })
    router.refresh()
  }
  const [loadingId, setLoadingId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const editing = ambassadors.find((a) => a.id === editingId) ?? null
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [featurePermissions, setFeaturePermissions] = useState<Record<string, boolean | null>>({})
  const [formData, setFormData] = useState({
    firstName: '',
    lastName: '',
    email: '',
    password: '',
    dateOfBirth: '',
    phone: '',
    phoneCountryCode: 'US',
    coachId: '',
    address: {
      address1: '',
      address2: '',
      city: '',
      state: '',
      postalCode: '',
      country: 'US',
    } as AddressData,
    // Parent/Guardian fields (for under 18)
    parentFirstName: '',
    parentLastName: '',
    parentEmail: '',
    parentPhone: '',
    parentPhoneCountryCode: 'US',
    parentRelationship: '',
  })

  const age = useMemo(() => calculateAgeFromDate(formData.dateOfBirth), [formData.dateOfBirth])
  const requiresParentalConsent = age !== null && age < 18

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsSubmitting(true)
    setError(null)

    // Validate parental consent for under 18
    if (requiresParentalConsent) {
      if (!formData.parentFirstName || !formData.parentLastName || !formData.parentEmail) {
        setError('Parent/guardian information is required for ambassadors under 18')
        setIsSubmitting(false)
        return
      }
    }

    const form = new FormData()
    form.set('firstName', formData.firstName)
    form.set('lastName', formData.lastName)
    form.set('email', formData.email)
    form.set('password', formData.password)
    form.set('dateOfBirth', formData.dateOfBirth)
    form.set('phone', formData.phone)
    form.set('phoneCountryCode', formData.phoneCountryCode)
    form.set('coachId', formData.coachId)

    // Address fields
    form.set('address1', formData.address.address1)
    form.set('address2', formData.address.address2)
    form.set('city', formData.address.city)
    form.set('state', formData.address.state)
    form.set('postalCode', formData.address.postalCode)
    form.set('country', formData.address.country)

    // Parent fields (if required)
    if (requiresParentalConsent) {
      form.set('parentFirstName', formData.parentFirstName)
      form.set('parentLastName', formData.parentLastName)
      form.set('parentEmail', formData.parentEmail)
      form.set('parentPhone', formData.parentPhone)
      form.set('parentPhoneCountryCode', formData.parentPhoneCountryCode)
      form.set('parentRelationship', formData.parentRelationship)
    }

    // Feature permissions (filter out nulls = use default)
    const permissionsToSet = Object.entries(featurePermissions)
      .filter(([_, value]) => value !== null)
      .map(([feature, granted]) => ({ feature, granted: granted as boolean }))

    if (permissionsToSet.length > 0) {
      form.set('featurePermissions', JSON.stringify(permissionsToSet))
    }

    const result = await createAmbassadorAccount(form)

    if (result.error) {
      setError(result.error)
    } else {
      const who = `${formData.firstName} ${formData.lastName}`.trim()
      const pc = 'parentConsent' in result ? result.parentConsent : null
      setNotice(
        !pc
          ? { text: `${who}'s account was created.`, tone: 'ok' }
          : pc.emailed
            ? { text: `${who}'s account was created. We've emailed their parent${pc.to ? ` (${pc.to})` : ''} to ask for consent. ${formData.firstName} can sign in once the parent says yes.`, tone: 'ok' }
            : { text: `${who}'s account was created, but the email to their parent couldn't be sent. ${formData.firstName} can't sign in until the parent says yes. Use "Send again" on their row.`, tone: 'warn' }
      )
      setIsCreateOpen(false)
      setFormData({
        firstName: '',
        lastName: '',
        email: '',
        password: '',
        dateOfBirth: '',
        phone: '',
        phoneCountryCode: 'US',
        coachId: '',
        address: {
          address1: '',
          address2: '',
          city: '',
          state: '',
          postalCode: '',
          country: 'US',
        },
        parentFirstName: '',
        parentLastName: '',
        parentEmail: '',
        parentPhone: '',
        parentPhoneCountryCode: 'US',
        parentRelationship: '',
      })
      setFeaturePermissions({})
    }
    setIsSubmitting(false)
  }

  const handleStatusChange = async (
    ambassadorId: string,
    status: 'PENDING' | 'APPROVED' | 'INACTIVE' | 'COMPLETED' | 'ON_HOLD'
  ) => {
    setLoadingId(ambassadorId)
    const r = await updateAmbassadorStatus(ambassadorId, status)
    setLoadingId(null)
    if (r && 'error' in r && r.error) setNotice({ text: r.error, tone: 'warn' })
  }

  const createButton = (
    <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
      <DialogTrigger asChild>
        <Button>
          <Plus className="h-4 w-4 mr-2" />
          Create Ambassador
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Create New Ambassador</DialogTitle>
          <DialogDescription>
            Add a new ambassador (ages 10-24) and assign them to a coach.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleCreateSubmit} className="space-y-6">
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-2 rounded text-sm">
              {error}
            </div>
          )}

          {/* Basic Information Section */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-gray-900 border-b pb-2">Basic Information</h3>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="firstName">First Name *</Label>
                <Input
                  id="firstName"
                  value={formData.firstName}
                  onChange={(e) => setFormData({ ...formData, firstName: e.target.value })}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="lastName">Last Name *</Label>
                <Input
                  id="lastName"
                  value={formData.lastName}
                  onChange={(e) => setFormData({ ...formData, lastName: e.target.value })}
                  required
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="email">Email *</Label>
              <Input
                id="email"
                type="email"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                placeholder="name@example.com"
                required
              />
            </div>

            <div className="space-y-2">
              <Label>Password *</Label>
              <PasswordInput
                value={formData.password}
                onChange={(value) => setFormData({ ...formData, password: value })}
                showGenerator={true}
                showRequirements={true}
                showStrengthMeter={true}
              />
            </div>

            <div className="space-y-2">
              <Label>Date of Birth * (Age 10-24)</Label>
              <DateOfBirthInput
                value={formData.dateOfBirth}
                onChange={(value) => setFormData({ ...formData, dateOfBirth: value })}
                minAge={10}
                maxAge={24}
              />
            </div>

            <div className="space-y-2">
              <Label>Phone</Label>
              <PhoneInput
                value={formData.phone}
                countryCode={formData.phoneCountryCode}
                onChange={(value, countryCode) =>
                  setFormData({ ...formData, phone: value, phoneCountryCode: countryCode })
                }
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="coachId">Assign to Coach *</Label>
              <Select
                value={formData.coachId}
                onValueChange={(value) => setFormData({ ...formData, coachId: value })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select a coach" />
                </SelectTrigger>
                <SelectContent>
                  {coaches.map((coach) => (
                    <SelectItem key={coach.id} value={coach.id}>
                      {coach.name} ({coach.email})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Address Section */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-gray-900 border-b pb-2">Address</h3>
            <AddressInput
              value={formData.address}
              onChange={(address) => setFormData({ ...formData, address })}
            />
          </div>

          {/* Parental Consent Section (conditional) */}
          {requiresParentalConsent && (
            <div className="space-y-4 p-4 bg-amber-50 border border-amber-200 rounded-lg">
              <div className="flex items-center gap-2 text-amber-700">
                <AlertTriangle className="h-5 w-5" />
                <h3 className="text-sm font-semibold">Parent/Guardian Information Required</h3>
              </div>
              <p className="text-sm text-amber-700">
                This ambassador is under 18 years old. Parent/guardian consent and information is required.
                We&apos;ll email the parent or guardian to ask for their consent. The ambassador can&apos;t sign in until they say yes.
              </p>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="parentFirstName">Parent First Name *</Label>
                  <Input
                    id="parentFirstName"
                    value={formData.parentFirstName}
                    onChange={(e) => setFormData({ ...formData, parentFirstName: e.target.value })}
                    required={requiresParentalConsent}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="parentLastName">Parent Last Name *</Label>
                  <Input
                    id="parentLastName"
                    value={formData.parentLastName}
                    onChange={(e) => setFormData({ ...formData, parentLastName: e.target.value })}
                    required={requiresParentalConsent}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="parentEmail">Parent Email *</Label>
                <Input
                  id="parentEmail"
                  type="email"
                  value={formData.parentEmail}
                  onChange={(e) => setFormData({ ...formData, parentEmail: e.target.value })}
                  placeholder="name@example.com"
                  required={requiresParentalConsent}
                />
                <p className="text-xs text-amber-700">
                  A login will be created for the parent to monitor their child&apos;s account.
                </p>
              </div>

              <div className="space-y-2">
                <Label>Parent Phone</Label>
                <PhoneInput
                  value={formData.parentPhone}
                  countryCode={formData.parentPhoneCountryCode}
                  onChange={(value, countryCode) =>
                    setFormData({ ...formData, parentPhone: value, parentPhoneCountryCode: countryCode })
                  }
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="parentRelationship">Relationship to Ambassador *</Label>
                <Select
                  value={formData.parentRelationship}
                  onValueChange={(value) => setFormData({ ...formData, parentRelationship: value })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select relationship" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Mother">Mother</SelectItem>
                    <SelectItem value="Father">Father</SelectItem>
                    <SelectItem value="Guardian">Legal Guardian</SelectItem>
                    <SelectItem value="Grandparent">Grandparent</SelectItem>
                    <SelectItem value="Other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}

          {/* Feature Permissions Section */}
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-gray-900 border-b pb-2">Feature Permissions</h3>
            <p className="text-sm text-gray-500">
              Customize which features this ambassador can access. &quot;Default&quot; uses the role-based setting.
            </p>

            <div className="border rounded-lg divide-y">
              {(features || []).filter(f => f.isEnabled).map((feature) => {
                const info = FEATURE_INFO[feature.feature] || { label: feature.feature, description: '' }
                const roleDefault = feature.enabledForAmbassadors
                const currentValue = featurePermissions[feature.feature]

                return (
                  <div key={feature.id} className="p-3 flex items-center justify-between">
                    <div className="flex-1">
                      <span className="font-medium text-sm">{info.label}</span>
                      <p className="text-xs text-gray-500">
                        Role default: {roleDefault ? 'Allowed' : 'Not allowed'}
                      </p>
                    </div>
                    <Select
                      value={currentValue === null || currentValue === undefined ? 'default' : (currentValue ? 'granted' : 'denied')}
                      onValueChange={(value) => {
                        if (value === 'default') {
                          const updated = { ...featurePermissions }
                          delete updated[feature.feature]
                          setFeaturePermissions(updated)
                        } else {
                          setFeaturePermissions({
                            ...featurePermissions,
                            [feature.feature]: value === 'granted'
                          })
                        }
                      }}
                    >
                      <SelectTrigger className="w-36">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="default">
                          Default ({roleDefault ? 'Allow' : 'Deny'})
                        </SelectItem>
                        <SelectItem value="granted">Grant Access</SelectItem>
                        <SelectItem value="denied">Deny Access</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-4 border-t">
            <Button type="button" variant="outline" onClick={() => setIsCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting || !formData.firstName || !formData.lastName || !formData.email || !formData.password || !formData.coachId || !formData.dateOfBirth}>
              {isSubmitting ? 'Creating...' : 'Create Ambassador'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )

  if (ambassadors.length === 0) {
    return (
      <div className="text-center py-8">
        <Users className="mx-auto h-12 w-12 text-gray-300" />
        <p className="mt-4 text-gray-500">{emptyText ?? 'No ambassadors in the system yet'}</p>
        {notice && (
        <div role="status" className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2 text-sm ${notice.tone === 'ok' ? 'border-green-200 bg-green-50 text-green-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
          <span className="min-w-0">{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="shrink-0 font-semibold underline">Dismiss</button>
        </div>
      )}
        <div className="mt-4">{createButton}</div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {editing && (
        <EditAmbassadorDialog
          key={editing.id}
          ambassador={editing}
          consentState={consents[editing.id]?.state ?? null}
          coaches={coaches}
          onClose={() => setEditingId(null)}
        />
      )}
      {notice && (
        <div role="status" className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2 text-sm ${notice.tone === 'ok' ? 'border-green-200 bg-green-50 text-green-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
          <span className="min-w-0">{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="shrink-0 font-semibold underline">Dismiss</button>
        </div>
      )}
      <div className="flex justify-end">{createButton}</div>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="border-b text-left">
              <th className="pb-3 font-medium text-gray-500">Ambassador</th>
              <th className="pb-3 font-medium text-gray-500">Coach</th>
              <th className="pb-3 font-medium text-gray-500">Region</th>
              <th className="pb-3 font-medium text-gray-500">Status</th>
              <th className="pb-3 font-medium text-gray-500">Assessment</th>
              <th className="pb-3 font-medium text-gray-500">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {ambassadors.map((ambassador) => (
              <tr key={ambassador.id} className="hover:bg-gray-50">
                <td className="py-4">
                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 rounded-full bg-primary-100 flex items-center justify-center">
                      <span className="text-sm font-medium text-primary-700">
                        {(ambassador.firstName?.[0] || '?').toUpperCase()}{(ambassador.lastName?.[0] || '?').toUpperCase()}
                      </span>
                    </div>
                    <div>
                      <p className="font-medium text-gray-900">
                        {ambassador.userId ? (
                          <Link href={personPath(ambassador.userId)} className="underline decoration-gray-300 underline-offset-2 hover:text-primary-700 hover:decoration-primary-700" title={`Everything ${ambassador.firstName} is part of`}>
                            {ambassador.firstName} {ambassador.lastName}
                          </Link>
                        ) : (
                          <>{ambassador.firstName} {ambassador.lastName}</>
                        )}
                      </p>
                      <p className="text-sm text-gray-500">
                        {ambassador.email || 'No email'}
                      </p>
                    </div>
                  </div>
                </td>
                <td className="py-4">
                  <p className="text-gray-900">
                    <Link href={personPath(ambassador.coach.user.id)} className="underline decoration-gray-300 underline-offset-2 hover:text-primary-700 hover:decoration-primary-700">
                      {ambassador.coach.firstName} {ambassador.coach.lastName}
                    </Link>
                  </p>
                  <p className="text-sm text-gray-500">{ambassador.coach.user.email}</p>
                </td>
                <td className="py-4 text-gray-600">
                  {ambassador.region || '-'}
                </td>
                <td className="py-4">
                  <Badge variant={statusVariants[ambassador.status]}>
                    {statusOptions.find((o) => o.value === ambassador.status)?.label ?? ambassador.status}
                  </Badge>
                  {consents[ambassador.id] && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      <span className={`rounded-full px-2 py-0.5 font-medium ${consents[ambassador.id].state === 'GIVEN' || consents[ambassador.id].state === 'CLOSED' ? 'bg-green-50 text-green-800' : consents[ambassador.id].state === 'DECLINED' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-800'}`}>
                        {consents[ambassador.id].label}
                      </span>
                      {consents[ambassador.id].state !== 'GIVEN' && consents[ambassador.id].state !== 'CLOSED' && askAgainId !== ambassador.id && (
                        <button type="button"
                          onClick={() => (consents[ambassador.id].state === 'DECLINED' ? setAskAgainId(ambassador.id) : sendAgain(ambassador.id, ambassador.firstName))}
                          disabled={resendingId === ambassador.id}
                          className="font-semibold text-primary-700 underline disabled:opacity-60" aria-label={`Send the parent consent email again for ${ambassador.firstName} ${ambassador.lastName}`}>
                          {resendingId === ambassador.id ? 'Sending...' : 'Send again'}
                        </button>
                      )}
                      {askAgainId === ambassador.id && (
                        <div role="group" aria-label={`Ask ${ambassador.firstName}'s parent again`} className="mt-1 w-full max-w-xs rounded-lg border border-amber-200 bg-amber-50 p-2 text-amber-900">
                          <p>{ambassador.firstName}&apos;s parent said no{consents[ambassador.id].noOn ? ` on ${consents[ambassador.id].noOn}` : ''}. Ask them again with a new link?</p>
                          <div className="mt-1.5 flex flex-wrap gap-2">
                            <button type="button" onClick={() => sendAgain(ambassador.id, ambassador.firstName, true)} className="rounded border border-amber-300 bg-white px-2 py-1 font-semibold">Yes, ask again</button>
                            <button type="button" onClick={() => setAskAgainId(null)} className="rounded border border-gray-300 bg-white px-2 py-1 font-semibold text-gray-800">Cancel</button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </td>
                <td className="py-4">
                  <Badge variant="secondary">
                    {ambassador.assessmentStatus.replace('_', ' ')}
                  </Badge>
                </td>
                <td className="py-4">
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setEditingId(ambassador.id)}
                      aria-label={`Edit ${ambassador.firstName} ${ambassador.lastName}`}
                      title="Edit details"
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    {ambassador.status === 'PENDING' && (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-green-700 border-green-200 hover:bg-green-50"
                          onClick={() => handleStatusChange(ambassador.id, 'APPROVED')}
                          disabled={loadingId === ambassador.id}
                          aria-label={`Approve ${ambassador.firstName} ${ambassador.lastName}`}
                          title="Approve"
                        >
                          <Check className="h-4 w-4" />
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-red-600 border-red-200 hover:bg-red-50"
                          onClick={() => handleStatusChange(ambassador.id, 'ON_HOLD')}
                          disabled={loadingId === ambassador.id}
                          aria-label={`Put ${ambassador.firstName} ${ambassador.lastName} on hold`}
                          title="Put on hold"
                        >
                          <X className="h-4 w-4" />
                        </Button>
                      </>
                    )}
                    {ambassador.status !== 'PENDING' && (
                      <select
                        value={ambassador.status}
                        onChange={(e) =>
                          handleStatusChange(
                            ambassador.id,
                            e.target.value as 'PENDING' | 'APPROVED' | 'INACTIVE' | 'COMPLETED' | 'ON_HOLD'
                          )
                        }
                        disabled={loadingId === ambassador.id}
                        aria-label={`Status of ${ambassador.firstName} ${ambassador.lastName}`}
                        className="text-sm border rounded px-2 py-1"
                      >
                        {statusOptions.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
