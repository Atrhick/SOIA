'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { createEvent, updateEvent, deleteEvent } from '@/lib/actions/events'
import { fmtDay } from '@/components/event-plans/overview-format'
import { eventStoredToInput } from '@/lib/event-plans/dates'
import {
  Calendar,
  Plus,
  Trash2,
  Edit2,
  MapPin,
  Users,
  CheckCircle,
  Clock,
} from 'lucide-react'
import { NoBreak } from '@/components/ui/no-break'

interface Event {
  id: string
  name: string
  description: string | null
  location: string | null
  startDate: string
  endDate: string | null
  requireOnboardingComplete: boolean
  requiredApprovedAmbassadors: number
  isActive: boolean
  createdAt: string
  rsvpCounts: {
    yes: number
    no: number
    maybe: number
  }
  qualifiedCount: number
  /** P3-14: the coach who made it (a coach event), else null. */
  coachName?: string | null
  /** The event's zone label as on its day ("PT"): its plan's zone, else the app default. */
  zoneLabel: string
  /** The start time with its zone label, "8 am PT". */
  startClock: string
  /** The zone comes from the event's plan (not the app default). */
  hasPlanZone: boolean
  /** Started already (worked out on the server, in the event's zone). */
  past: boolean
}

interface Stats {
  total: number
  upcoming: number
  active: number
  totalRsvps: number
}

export function AdminEventsClient({
  events,
  stats,
  newEventZoneLabel,
  planningOn = false,
  planIds = {},
  archivedPlanIds = {},
}: {
  events: Event[]
  stats: Stats
  /** The app default zone's label ("CT"): a new event has no plan, so its times are in that zone. */
  newEventZoneLabel: string
  /** Event planning (FeatureConfig EVENT_PLANNING) is on: show "Plan this event" / "Open plan". */
  planningOn?: boolean
  /** eventId -> planId for events that already have a plan. */
  planIds?: Record<string, string>
  /** eventId -> planId for events whose plan is archived (they can't get a second plan; restore that one). */
  archivedPlanIds?: Record<string, string>
}) {
  const [showForm, setShowForm] = useState(false)
  const [editingEvent, setEditingEvent] = useState<Event | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState('')

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setIsLoading(true)
    setError('')

    const formData = new FormData(e.currentTarget)
    const result = editingEvent
      ? await updateEvent(editingEvent.id, formData)
      : await createEvent(formData)

    if (result.error) {
      setError(result.error)
    } else {
      setShowForm(false)
      setEditingEvent(null)
      ;(e.target as HTMLFormElement).reset()
    }
    setIsLoading(false)
  }

  const handleDelete = async (eventId: string) => {
    if (!confirm('Are you sure you want to delete this event?')) return
    setIsLoading(true)
    setError('')
    const result = await deleteEvent(eventId)
    if (result.error) setError(result.error)
    setIsLoading(false)
  }

  const handleEdit = (event: Event) => {
    setEditingEvent(event)
    setShowForm(true)
  }

  // Event dates are stored as typed (the wall clock in the event's zone, in the UTC fields; see eventInputToStored),
  // so they are read straight from the string: the same day on the server and in every browser, whatever its zone.
  const showDay = (dateStr: string) => fmtDay(dateStr.slice(0, 10), { year: true })

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Events</h1>
          <p className="text-gray-600">Create and manage events</p>
        </div>
        <Button onClick={() => { setEditingEvent(null); setShowForm(!showForm) }}>
          <Plus className="h-4 w-4 mr-2" />
          New Event
        </Button>
      </div>

      {/* Stats Cards */}
      <div className="stat-grid grid grid-cols-2 gap-4 md:grid-cols-4">
        <Card>
          <CardContent className="py-4">
            <div className="flex items-center gap-4">
              <div className="p-3 bg-primary-100 rounded-lg">
                <Calendar className="h-6 w-6 text-primary-700" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.total}</p>
                <p className="text-sm text-gray-500">Total Events</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-4">
            <div className="flex items-center gap-4">
              <div className="p-3 bg-blue-100 rounded-lg">
                <Clock className="h-6 w-6 text-blue-600" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.upcoming}</p>
                <p className="text-sm text-gray-500">Upcoming</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-4">
            <div className="flex items-center gap-4">
              <div className="p-3 bg-green-100 rounded-lg">
                <CheckCircle className="h-6 w-6 text-green-600" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.active}</p>
                <p className="text-sm text-gray-500">Active</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-4">
            <div className="flex items-center gap-4">
              <div className="p-3 bg-purple-100 rounded-lg">
                <Users className="h-6 w-6 text-purple-600" />
              </div>
              <div>
                <p className="text-2xl font-bold">{stats.totalRsvps}</p>
                <p className="text-sm text-gray-500">Total RSVPs</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {error && (
        <div role="alert" className="p-4 bg-red-50 text-red-700 rounded-lg"><NoBreak>{error}</NoBreak></div>
      )}

      {/* Create/Edit Form */}
      {showForm && (
        <Card>
          <CardHeader>
            <CardTitle>
              {editingEvent ? 'Edit Event' : 'Create New Event'}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <Input
                name="name"
                label="Event Name"
                placeholder="Annual Conference 2025"
                defaultValue={editingEvent?.name}
                required
              />

              <div>
                <label htmlFor="event-description" className="block text-sm font-medium text-gray-700 mb-1">
                  Description
                </label>
                <textarea
                  id="event-description"
                  name="description"
                  rows={3}
                  className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  placeholder="Event details..."
                  defaultValue={editingEvent?.description || ''}
                />
              </div>

              <Input
                name="location"
                label="Location"
                placeholder="New York, NY"
                defaultValue={editingEvent?.location || ''}
              />

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <Input
                  name="startDate"
                  label="Start Date"
                  type="datetime-local"
                  defaultValue={editingEvent ? eventStoredToInput(editingEvent.startDate) : undefined}
                  required
                />
                <Input
                  name="endDate"
                  label="End Date (optional)"
                  type="datetime-local"
                  defaultValue={editingEvent?.endDate ? eventStoredToInput(editingEvent.endDate) : ''}
                />
              </div>
              <p className="text-sm text-gray-700">
                <NoBreak>{editingEvent?.hasPlanZone
                  ? `Times are ${editingEvent.zoneLabel}, the time zone set on this event's plan.`
                  : `Times are ${editingEvent?.zoneLabel ?? newEventZoneLabel} (Central Time).`}</NoBreak>
              </p>
              {editingEvent && (planIds[editingEvent.id] || archivedPlanIds[editingEvent.id]) && (
                <p className="text-sm text-gray-700">
                  This event has a plan. If you move the day, its open tasks and milestones move with it, and so does its run of
                  show (same times, new day). Owners get one message listing what moved.
                </p>
              )}

              <div className="border-t pt-4">
                <h4 className="font-medium mb-3">Qualification Requirements</h4>
                <div className="space-y-3">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      name="requireOnboardingComplete"
                      value="true"
                      defaultChecked={editingEvent?.requireOnboardingComplete}
                      className="rounded border-gray-300"
                    />
                    <span className="text-sm">Require onboarding to be complete</span>
                  </label>
                  <div>
                    <label htmlFor="event-required-ambassadors" className="block text-sm font-medium text-gray-700 mb-1">
                      Required Approved Ambassadors
                    </label>
                    <input
                      id="event-required-ambassadors"
                      type="number"
                      name="requiredApprovedAmbassadors"
                      min="0"
                      defaultValue={editingEvent?.requiredApprovedAmbassadors || 0}
                      className="flex h-10 w-32 rounded-md border border-input bg-background px-3 py-2 text-sm"
                    />
                  </div>
                </div>
              </div>

              {editingEvent && (
                <div className="border-t pt-4">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      name="isActive"
                      value="true"
                      defaultChecked={editingEvent.isActive}
                      className="rounded border-gray-300"
                    />
                    <span className="text-sm">Event is active</span>
                  </label>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-4 border-t">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => { setShowForm(false); setEditingEvent(null) }}
                >
                  Cancel
                </Button>
                <Button type="submit" isLoading={isLoading}>
                  {editingEvent ? 'Save Changes' : 'Create Event'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Events List */}
      <Card>
        <CardHeader>
          <CardTitle>All Events</CardTitle>
        </CardHeader>
        <CardContent>
          {events.length > 0 ? (
            <div className="space-y-4">
              {events.map((event) => (
                <div
                  key={event.id}
                  className="p-4 border rounded-lg space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="font-medium">{event.name}</h4>
                        {!event.isActive && (
                          <Badge variant="secondary">Inactive</Badge>
                        )}
                        {event.past && (
                          <Badge variant="secondary">Past</Badge>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1 text-sm text-gray-500">
                        <span className="flex items-center gap-1">
                          <Calendar className="h-3 w-3" />
                          {showDay(event.startDate)}{event.startClock ? ` · ${event.startClock}` : ''}
                          {event.endDate && event.endDate.slice(0, 10) !== event.startDate.slice(0, 10) && ` - ${showDay(event.endDate)}`}
                        </span>
                        {event.location && (
                          <span className="flex items-center gap-1">
                            <MapPin className="h-3 w-3" />
                            <NoBreak>{event.location}</NoBreak>
                          </span>
                        )}
                        {event.coachName && <span className="text-gray-700">Coach: {event.coachName}</span>}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {planningOn && archivedPlanIds[event.id] && !planIds[event.id] && (
                        <span className="inline-flex min-h-[44px] items-center gap-1.5 text-sm text-gray-700">
                          Archived plan
                          <span aria-hidden="true">·</span>
                          <Link
                            href={`/admin/plans/${archivedPlanIds[event.id]}`}
                            className="inline-flex min-h-[44px] items-center font-medium text-primary-700 underline hover:text-primary-800"
                          >
                            Restore
                            <span className="sr-only"> the archived plan for {event.name}</span>
                          </Link>
                        </span>
                      )}
                      {/* Past events can't be planned (spec): only "Open plan" stays for a past event that has one. */}
                      {planningOn && !(archivedPlanIds[event.id] && !planIds[event.id]) && (planIds[event.id] || !event.past) && (
                        <Link
                          href={planIds[event.id] ? `/admin/plans/${planIds[event.id]}` : `/admin/events/${event.id}/plan/new`}
                          className={planIds[event.id]
                            ? 'inline-flex min-h-[44px] items-center rounded-lg border border-gray-300 bg-white px-3.5 text-sm font-medium text-gray-700 hover:bg-gray-50'
                            : 'inline-flex min-h-[44px] items-center rounded-lg bg-primary-700 px-3.5 text-sm font-semibold text-white hover:bg-primary-800'}
                        >
                          <NoBreak>{planIds[event.id] ? 'Open plan' : 'Plan this event'}</NoBreak>
                          <span className="sr-only"> for {event.name}</span>
                        </Link>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-11 min-w-[44px]"
                        onClick={() => handleEdit(event)}
                        aria-label={`Edit ${event.name}`}
                        title="Edit event"
                      >
                        <Edit2 className="h-4 w-4" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-11 min-w-[44px] text-red-600"
                        onClick={() => handleDelete(event.id)}
                        aria-label={`Delete ${event.name}`}
                        title="Delete event"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>

                  {event.description && (
                    <p className="text-sm text-gray-600"><NoBreak>{event.description}</NoBreak></p>
                  )}

                  {/* QA D4: each pill stays on one line ("0 Yes", "Qualified: 0"); the row wraps between pills. */}
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="whitespace-nowrap text-gray-500">RSVPs:</span>
                      <Badge variant="success" className="whitespace-nowrap text-xs">
                        {event.rsvpCounts.yes} Yes
                      </Badge>
                      <Badge variant="secondary" className="whitespace-nowrap text-xs">
                        {event.rsvpCounts.maybe} Maybe
                      </Badge>
                      <Badge variant="destructive" className="whitespace-nowrap text-xs">
                        {event.rsvpCounts.no} No
                      </Badge>
                    </div>
                    <span className="whitespace-nowrap text-gray-500">
                      Qualified: {event.qualifiedCount}
                    </span>
                  </div>

                  <div className="text-xs text-gray-500">
                    Requirements:{' '}
                    {event.requireOnboardingComplete && 'Onboarding complete'}
                    {event.requireOnboardingComplete && event.requiredApprovedAmbassadors > 0 && ', '}
                    {event.requiredApprovedAmbassadors > 0 && `${event.requiredApprovedAmbassadors} approved ambassadors`}
                    {!event.requireOnboardingComplete && event.requiredApprovedAmbassadors === 0 && 'None'}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-center py-8">
              <Calendar className="mx-auto h-12 w-12 text-gray-300" />
              <p className="mt-4 text-gray-500">No events yet</p>
              <Button className="mt-4" onClick={() => setShowForm(true)}>
                <Plus className="h-4 w-4 mr-2" />
                Create First Event
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
