ObjC.import('Foundation')
ObjC.import('EventKit')

const EVENTS = 0
const FULL = 3
const FREQUENCIES = { daily: 0, weekly: 1, monthly: 2, yearly: 3 }

const text = value => String(ObjC.unwrap(value) || '')

function calendars(store) {
  const all = store.calendarsForEntityType(EVENTS)
  const chosen = store.defaultCalendarForNewEvents
  const chosenId = chosen.isNil() ? '' : text(chosen.calendarIdentifier)
  const found = []
  for (let i = 0; i < Number(all.count); i++) {
    const calendar = all.objectAtIndex(i)
    if (!calendar.valueForKey('allowsContentModifications').boolValue) continue
    const id = text(calendar.calendarIdentifier)
    found.push({ default: id === chosenId, id, title: text(calendar.title) })
  }
  return found
}

function add(store, wanted) {
  const date = seconds => $.NSDate.dateWithTimeIntervalSince1970(seconds)
  const event = $.EKEvent.eventWithEventStore(store)
  event.title = wanted.title
  event.allDay = wanted.all_day
  event.startDate = date(wanted.start)
  event.endDate = date(wanted.end)
  event.calendar = store.calendarWithIdentifier(wanted.calendar_id)
  if (wanted.location) event.location = wanted.location
  if (wanted.notes) event.notes = wanted.notes
  if (wanted.alert_minutes !== null) event.addAlarm($.EKAlarm.alarmWithRelativeOffset(-60 * wanted.alert_minutes))
  if (wanted.repeat) {
    const until = wanted.repeat_until ? $.EKRecurrenceEnd.recurrenceEndWithEndDate(date(wanted.repeat_until)) : $()
    event.addRecurrenceRule(
      $.EKRecurrenceRule.alloc.initRecurrenceWithFrequencyIntervalEnd(FREQUENCIES[wanted.repeat], 1, until)
    )
  }
  const error = Ref()
  if (!store.saveEventSpanCommitError(event, 0, true, error)) {
    return { status: 'failed', error: error[0] && !error[0].isNil() ? text(error[0].localizedDescription) : '' }
  }
  return { status: 'ok', id: text(event.eventIdentifier) }
}

// Access is asked for by read_events.js, which always runs first.
function run(argv) {
  if (Number($.EKEventStore.authorizationStatusForEntityType(EVENTS)) !== FULL) return JSON.stringify({ status: 'denied' })
  const store = $.EKEventStore.alloc.init
  if (argv[0] === 'calendars') return JSON.stringify({ status: 'ok', calendars: calendars(store) })
  return JSON.stringify(add(store, JSON.parse(argv[1])))
}
