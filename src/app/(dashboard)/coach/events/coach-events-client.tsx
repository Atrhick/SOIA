'use client'

import { useState } from 'react'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { submitRSVP } from '@/lib/actions/events'
import { fmtDay } from '@/components/event-plans/overview-format'
import { cn } from '@/lib/utils'
import { CoachEventActions, NewCoachEventButton, type CoachOwnEvent, type CoachProgramOption } from '@/components/event-plans/coach-event-form'
import {
  Calendar,
  MapPin,
  CheckCircle,
  XCircle,
  AlertCircle,
  Clock,
} from 'lucide-react'
import { NoBreak } from '@/components/ui/no-break'

// Event dates are stored as typed (the wall clock in the event's zone, in the UTC fields), so the day is read straight from
// the string: "Sat 20 Feb 2027" on the server and in every browser, whatever its zone (as /admin/events).
const showDay = (iso: string) => fmtDay(iso.slice(0, 10), { year: true })

interface Event {
  id: string
  name: string
  description: string | null
  location: string | null
  startDate: string
  endDate: string | null
  /** The start time with the event's zone label, "8 am PT". */
  startClock: string
  requireOnboardingComplete: boolean
  requiredApprovedAmbassadors: number
  rsvpStatus: 'YES' | 'NO' | 'MAYBE' | null
  isQualified: boolean
  qualificationReasons: string[]
  /** P3-14: set when this is the coach's own event. */
  own?: CoachOwnEvent | null
}

export function CoachEventsClient({
  upcomingEvents,
  pastEvents,
  canRunEvents = false,
  programs = [],
  newEventZoneLabel = 'CT',
}: {
  upcomingEvents: Event[]
  pastEvents: Event[]
  /** P3-14: "Available to Coaches" is on: show "New event" and the own-event actions. */
  canRunEvents?: boolean
  programs?: CoachProgramOption[]
  /** The app default zone's label: a new event has no plan, so its times are in that zone. */
  newEventZoneLabel?: string
}) {
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState('')
  const [activeTab, setActiveTab] = useState<'upcoming' | 'past'>('upcoming')

  const handleRSVP = async (eventId: string, status: 'YES' | 'NO' | 'MAYBE') => {
    setIsLoading(true)
    setError('')
    const result = await submitRSVP(eventId, status)
    if (result.error) {
      setError(result.error)
    }
    setIsLoading(false)
  }

  const events = activeTab === 'upcoming' ? upcomingEvents : pastEvents

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-gray-900">Events</h1>
          <p className="text-gray-600">{canRunEvents ? 'View upcoming events and RSVP, or make an event for your program' : 'View upcoming events and RSVP'}</p>
        </div>
        {canRunEvents && <NewCoachEventButton programs={programs} zoneLabel={newEventZoneLabel} />}
      </div>

      {/* Stats */}
      <div className="stat-grid grid grid-cols-2 gap-4 md:grid-cols-3">
        <Card>
          <CardContent className="py-4">
            <div className="flex items-center gap-4">
              <div className="p-3 bg-primary-100 rounded-lg">
                <Calendar className="h-6 w-6 text-primary-700" />
              </div>
              <div>
                <p className="text-2xl font-bold">{upcomingEvents.length}</p>
                <p className="text-sm text-gray-500">Upcoming Events</p>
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
                <p className="text-2xl font-bold">
                  {upcomingEvents.filter((e) => e.isQualified).length}
                </p>
                <p className="text-sm text-gray-500">Qualified For</p>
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
                <p className="text-2xl font-bold">
                  {upcomingEvents.filter((e) => e.rsvpStatus === 'YES').length}
                </p>
                <p className="text-sm text-gray-500">RSVPs Confirmed</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {error && (
        <div className="p-4 bg-red-50 text-red-600 rounded-lg"><NoBreak>{error}</NoBreak></div>
      )}

      {/* Tabs */}
      <div className="flex gap-2 border-b">
        <button
          onClick={() => setActiveTab('upcoming')}
          className={`px-4 py-2 font-medium border-b-2 transition-colors ${
            activeTab === 'upcoming'
              ? 'border-primary-500 text-primary-700'
              : 'border-transparent text-gray-500 hover:text-gray-700'
          }`}
        >
          Upcoming ({upcomingEvents.length})
        </button>
        <button
          onClick={() => setActiveTab('past')}
          className={`px-4 py-2 font-medium border-b-2 transition-colors ${
            activeTab === 'past'
              ? 'border-primary-500 text-primary-700'
              : 'border-transparent text-gray-500 hover:text-gray-700'
          }`}
        >
          Past ({pastEvents.length})
        </button>
      </div>

      {/* Events List */}
      <Card>
        <CardHeader>
          <CardTitle>
            {activeTab === 'upcoming' ? 'Upcoming Events' : 'Past Events'}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {events.length > 0 ? (
            <div className="space-y-4">
              {events.map((event) => (
                <div
                  key={event.id}
                  className={`p-4 border rounded-lg space-y-3 ${
                    !event.isQualified && activeTab === 'upcoming'
                      ? 'bg-gray-50 border-gray-200'
                      : ''
                  }`}
                >
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="font-medium">{event.name}</h4>
                        {event.own && <Badge variant="secondary" className="text-xs">Your event</Badge>}
                        {event.isQualified ? (
                          <Badge variant="success" className="text-xs">
                            <CheckCircle className="h-3 w-3 mr-1" />
                            Qualified
                          </Badge>
                        ) : (
                          <Badge variant="destructive" className="text-xs">
                            <XCircle className="h-3 w-3 mr-1" />
                            Not Qualified
                          </Badge>
                        )}
                        {event.rsvpStatus && (
                          <Badge
                            variant={
                              event.rsvpStatus === 'YES'
                                ? 'success'
                                : event.rsvpStatus === 'MAYBE'
                                  ? 'warning'
                                  : 'secondary'
                            }
                            className="text-xs"
                          >
                            RSVP: {event.rsvpStatus}
                          </Badge>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1 text-sm text-gray-500">
                        <span className="flex items-center gap-1">
                          <Calendar className="h-3 w-3" />
                          {showDay(event.startDate)}{event.startClock ? ` · ${event.startClock}` : ''}
                          {event.endDate && event.endDate.slice(0, 10) !== event.startDate.slice(0, 10) &&
                            ` - ${showDay(event.endDate)}`}
                        </span>
                        {event.location && (
                          <span className="flex items-center gap-1">
                            <MapPin className="h-3 w-3" />
                            <NoBreak>{event.location}</NoBreak>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {event.description && (
                    <p className="text-sm text-gray-600"><NoBreak>{event.description}</NoBreak></p>
                  )}

                  {/* Qualification Reasons */}
                  {!event.isQualified && event.qualificationReasons.length > 0 && (
                    <div className="bg-yellow-50 border border-yellow-200 rounded p-3">
                      <p className="text-sm font-medium text-yellow-800 flex items-center gap-1">
                        <AlertCircle className="h-4 w-4" />
                        To qualify for this event:
                      </p>
                      <ul className="mt-1 text-sm text-yellow-700 list-disc list-inside">
                        {event.qualificationReasons.map((reason, i) => (
                          <li key={i}><NoBreak>{reason}</NoBreak></li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {canRunEvents && event.own && <CoachEventActions event={event.own} programs={programs} />}

                  {/* RSVP Buttons */}
                  {activeTab === 'upcoming' && event.isQualified && (
                    <div className="flex flex-wrap gap-2 pt-2 border-t">
                      <Button
                        size="sm"
                        variant={event.rsvpStatus === 'YES' ? 'default' : 'outline'}
                        onClick={() => handleRSVP(event.id, 'YES')}
                        disabled={isLoading}
                        className={cn(
                          'h-11 min-w-[44px] text-sm',
                          event.rsvpStatus === 'YES' && 'bg-green-600 hover:bg-green-700'
                        )}
                      >
                        <CheckCircle className="h-4 w-4 mr-1" />
                        Yes
                      </Button>
                      <Button
                        size="sm"
                        variant={event.rsvpStatus === 'MAYBE' ? 'default' : 'outline'}
                        onClick={() => handleRSVP(event.id, 'MAYBE')}
                        disabled={isLoading}
                        className={cn(
                          'h-11 min-w-[44px] text-sm',
                          event.rsvpStatus === 'MAYBE' && 'bg-yellow-600 hover:bg-yellow-700'
                        )}
                      >
                        Maybe
                      </Button>
                      <Button
                        size="sm"
                        variant={event.rsvpStatus === 'NO' ? 'default' : 'outline'}
                        onClick={() => handleRSVP(event.id, 'NO')}
                        disabled={isLoading}
                        className={cn(
                          'h-11 min-w-[44px] text-sm',
                          event.rsvpStatus === 'NO' && 'bg-gray-600 hover:bg-gray-700'
                        )}
                      >
                        <XCircle className="h-4 w-4 mr-1" />
                        No
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="text-center py-8">
              <Calendar className="mx-auto h-12 w-12 text-gray-300" />
              <p className="mt-4 text-gray-500">
                {activeTab === 'upcoming'
                  ? 'No upcoming events'
                  : 'No past events'}
              </p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
