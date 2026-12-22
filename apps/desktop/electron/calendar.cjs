'use strict'

/**
 * Read-only access to the macOS calendar (every account the user added to Calendar.app: iCloud,
 * Google, Exchange). The events come from EventKit through `osascript`, which is part of macOS, so
 * there is no native module to build. EventKit expands repeating events itself.
 *
 * macOS shows its own permission prompt on behalf of the app that started osascript, using the
 * usage texts in package.json (`build.mac.extendInfo`).
 */

const OSASCRIPT = '/usr/bin/osascript'
const PRIVACY_SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars'
// Long enough for the user to read the system prompt and answer it.
const TIMEOUT_MS = 120_000
const MAX_RANGE_MS = 62 * 24 * 60 * 60 * 1000

// JavaScript for Automation. Values are read with valueForKey, which does not depend on how the
// bridge exposes each property (allDay / isAllDay). The completion handler is nil because the bridge
// cannot build this block; the answer is read from the authorization status instead.
const READ_EVENTS = `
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
`

/** Events overlapping the range: `{status: 'ok', events}`, `{status: 'denied'}` or `{status: 'error', error}`. */
async function readCalendarForIpc(range, { execFile, platform = process.platform }) {
  const startMs = Number(range?.startMs)
  const endMs = Number(range?.endMs)

  if (platform !== 'darwin') return { status: 'error', error: 'The calendar is only available on macOS.' }

  if (!(startMs < endMs) || endMs - startMs > MAX_RANGE_MS) {
    return { status: 'error', error: 'Bad date range.' }
  }

  const args = ['-l', 'JavaScript', '-e', READ_EVENTS, String(startMs / 1000), String(endMs / 1000)]

  try {
    const stdout = await new Promise((resolve, reject) => {
      execFile(OSASCRIPT, args, { maxBuffer: 16 * 1024 * 1024, timeout: TIMEOUT_MS }, (error, out, stderr) =>
        error ? reject(new Error(String(stderr || '').trim() || (error.killed ? 'Timed out.' : `osascript: ${error.code}`))) : resolve(out)
      )
    })

    const result = JSON.parse(stdout)

    if (result.status !== 'ok') return { status: 'denied' }

    return {
      status: 'ok',
      events: result.events
        .filter(event => Number.isFinite(event.startMs) && Number.isFinite(event.endMs))
        .sort((a, b) => a.startMs - b.startMs || a.title.localeCompare(b.title))
    }
  } catch (error) {
    return { status: 'error', error: error.message }
  }
}

module.exports = { PRIVACY_SETTINGS, READ_EVENTS, readCalendarForIpc }
