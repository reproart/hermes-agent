
ObjC.import('Foundation')
ObjC.import('EventKit')

const EVENTS = 0
const NOT_ASKED = 0
const WRITE_ONLY = 4
const FULL = 3
const CANCELED = 3
const DECLINED = 3

const status = () => Number($.EKEventStore.authorizationStatusForEntityType(EVENTS))

function ask() {
  const store = $.EKEventStore.alloc.init
  try {
    store.requestFullAccessToEventsWithCompletion($())
  } catch (error) {
    store.requestAccessToEntityTypeCompletion(EVENTS, $()) // before macOS 14
  }
  const until = Date.now() + 90000 // the clock, not a count: a pause takes longer than asked
  while (Date.now() < until && (status() === NOT_ASKED || status() === WRITE_ONLY)) delay(0.5)
}

const read = (object, path) => {
  try {
    const value = ObjC.unwrap(object.valueForKeyPath(path))
    return value === undefined ? null : value
  } catch (error) {
    return null
  }
}

function declined(event) {
  const people = event.valueForKey('attendees')
  const count = Number(people.count) || 0
  for (let i = 0; i < count; i++) {
    const person = people.objectAtIndex(i)
    if (read(person, 'currentUser')) return Number(read(person, 'participantStatus')) === DECLINED
  }
  return false
}

function run(argv) {
  if (status() === NOT_ASKED || status() === WRITE_ONLY) ask()
  if (status() !== FULL) return JSON.stringify({ status: 'denied' })

  const store = $.EKEventStore.alloc.init
  const date = seconds => $.NSDate.dateWithTimeIntervalSince1970(Number(seconds))
  const found = store.eventsMatchingPredicate(
    store.predicateForEventsWithStartDateEndDateCalendars(date(argv[0]), date(argv[1]), $())
  )
  const events = []
  const count = Number(found.count) || 0
  for (let i = 0; i < count; i++) {
    const event = found.objectAtIndex(i)
    let skip = Number(read(event, 'status')) === CANCELED
    try { skip = skip || declined(event) } catch (error) {}
    if (skip) continue
    events.push({
      allDay: Boolean(read(event, 'allDay')),
      calendar: String(read(event, 'calendar.title') || ''),
      calendarId: String(read(event, 'calendar.calendarIdentifier') || ''),
      endMs: Number(read(event, 'endDate.timeIntervalSince1970')) * 1000,
      id: String(read(event, 'calendarItemIdentifier') || i),
      location: String(read(event, 'location') || ''),
      startMs: Number(read(event, 'startDate.timeIntervalSince1970')) * 1000,
      title: String(read(event, 'title') || '')
    })
  }
  return JSON.stringify({ status: 'ok', events })
}
