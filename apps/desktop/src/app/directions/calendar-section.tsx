import { useStore } from '@nanostores/react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Codicon } from '@/components/ui/codicon'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useI18n } from '@/i18n'
import { type CalendarEvent, eventDate, eventsByDay } from '@/lib/calendar'
import { formatDue, localDate } from '@/lib/due-dates'
import { localeDateFormat } from '@/lib/locale-format'
import { cn } from '@/lib/utils'
import {
  $calendar,
  $calendarOn,
  $hiddenCalendars,
  CALENDAR_DAYS,
  calendarSupported,
  loadCalendar,
  setCalendarOn,
  toggleCalendar
} from '@/store/calendar'
import { beginNewCard } from '@/store/new-card'
import { $activeGatewayProfile } from '@/store/profile'

const MINUTE_MS = 60_000
const time = localeDateFormat({ hour: '2-digit', minute: '2-digit' })

/** Today's events from the Mac's calendar, with the coming week one click away. Nothing on other systems. */
export function CalendarSection() {
  const copy = useI18n().t.directions.calendar
  const on = useStore($calendarOn)
  const { error, events, status } = useStore($calendar)
  const hidden = useStore($hiddenCalendars)
  const [week, setWeek] = useState(false)
  const [now, setNow] = useState(Date.now)
  const today = localDate(new Date(now))

  useEffect(() => void loadCalendar(), [today])

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE_MS)

    return () => clearInterval(timer)
  }, [])

  if (!calendarSupported()) {
    return null
  }

  if (!on) {
    return (
      <Button className="self-start" onClick={() => setCalendarOn(true)} size="xs" title={copy.connectHint} variant="ghost">
        <Codicon name="calendar" size="0.875rem" />
        {copy.connect}
      </Button>
    )
  }

  const calendars = [...new Map(events.map(event => [event.calendarId, event.calendar]))].sort((a, b) =>
    a[1].localeCompare(b[1])
  )

  const days = eventsByDay(
    events.filter(event => !hidden.includes(event.calendarId)),
    today,
    CALENDAR_DAYS
  )

  const current = days.find(day => day.date === today)?.events ?? []
  const later = days.filter(day => day.date !== today)
  const laterCount = later.reduce((sum, day) => sum + day.events.length, 0)

  return (
    <section className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-xs font-semibold tracking-wide text-(--ui-text-secondary) uppercase">{copy.title}</h2>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button aria-label={copy.settings} size="icon-xs" title={copy.settings} variant="ghost">
              <Codicon name="settings" size="0.875rem" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {calendars.map(([id, name]) => (
              <DropdownMenuCheckboxItem
                checked={!hidden.includes(id)}
                key={id}
                onCheckedChange={() => toggleCalendar(id)}
                onSelect={event => event.preventDefault()}
              >
                {name}
              </DropdownMenuCheckboxItem>
            ))}
            {calendars.length > 0 && <DropdownMenuSeparator />}
            <DropdownMenuItem onSelect={() => setCalendarOn(false)}>{copy.disconnect}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {status === 'loading' && <p className="px-1 text-sm text-(--ui-text-tertiary)">{copy.loading}</p>}

      {status === 'denied' && (
        <div className="flex flex-wrap items-center gap-2 px-1">
          <p className="min-w-0 flex-1 text-sm text-(--ui-text-secondary)">{copy.denied}</p>
          <Button onClick={() => void window.hermesDesktop.calendar?.openSettings()} size="xs" variant="secondary">
            {copy.openSettings}
          </Button>
          <Button onClick={() => void loadCalendar()} size="xs" variant="ghost">
            {copy.retry}
          </Button>
        </div>
      )}

      {status === 'error' && (
        <p className="px-1 text-sm text-destructive">
          {copy.failed} {error}
        </p>
      )}

      {status === 'ready' && (
        <>
          {current.length === 0 && <p className="px-1 text-sm text-(--ui-text-tertiary)">{copy.free}</p>}
          <EventList events={current} now={now} today={today} />
          {laterCount > 0 && (
            <Button aria-expanded={week} className="self-start" onClick={() => setWeek(!week)} size="xs" variant="text">
              {week ? copy.hideWeek : copy.showWeek(laterCount)}
            </Button>
          )}
          {week &&
            later.map(day => (
              <div key={day.date}>
                <h3 className="px-1 pt-2 text-xs text-(--ui-text-tertiary)">{formatDue(day.date, today)}</h3>
                <EventList events={day.events} now={now} today={today} />
              </div>
            ))}
        </>
      )}
    </section>
  )
}

function EventList({ events, now, today }: { events: CalendarEvent[]; now: number; today: string }) {
  const { direction, directions } = useI18n().t
  const copy = directions.calendar

  const makeCard = (event: CalendarEvent) => {
    const date = eventDate(event)

    beginNewCard($activeGatewayProfile.get(), {
      body: [event.allDay ? '' : span(event), event.location].filter(Boolean).join('\n'),
      // A trip that began last week is due today, not overdue.
      due: date < today ? today : date,
      title: event.title || copy.untitled
    })
  }

  return (
    <ul className="flex flex-col">
      {events.map(event => {
        const running = !event.allDay && event.startMs <= now && now < event.endMs

        return (
          <li
            className={cn(
              'group/event flex items-center gap-2 rounded-md px-1 py-1 hover:bg-(--chrome-action-hover)',
              !event.allDay && event.endMs <= now && 'opacity-50'
            )}
            key={`${event.id}:${event.startMs}`}
          >
            <span
              className={cn(
                'w-24 shrink-0 text-xs tabular-nums',
                running ? 'font-semibold text-primary' : 'text-(--ui-text-secondary)'
              )}
            >
              {event.allDay ? copy.allDay : span(event)}
            </span>
            <span className="min-w-0 flex-1 truncate text-sm" title={event.location || undefined}>
              {event.title || copy.untitled}
            </span>
            <span className="max-w-32 shrink-0 truncate text-[0.6875rem] text-(--ui-text-tertiary)">{event.calendar}</span>
            <Button
              aria-label={`${direction.makeCard}: ${event.title}`}
              className="opacity-0 group-hover/event:opacity-100 focus-visible:opacity-100"
              onClick={() => makeCard(event)}
              size="icon-xs"
              title={direction.makeCard}
              variant="ghost"
            >
              <Codicon name="add" size="0.875rem" />
            </Button>
          </li>
        )
      })}
    </ul>
  )
}

const span = ({ endMs, startMs }: CalendarEvent) =>
  endMs > startMs ? `${time().format(startMs)}–${time().format(endMs)}` : time().format(startMs)
