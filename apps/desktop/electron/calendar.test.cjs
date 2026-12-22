const assert = require('node:assert/strict')
const test = require('node:test')
const vm = require('node:vm')

const { READ_EVENTS, readCalendarForIpc } = require('./calendar.cjs')
const { build } = require('../package.json')

const range = { endMs: 2_000_000, startMs: 1_000_000 }

// A stand-in for the ObjC bridge: objects answer valueForKey(Path), arrays have count/objectAtIndex.
const wrap = data => ({
  valueForKey: key => (Array.isArray(data[key]) ? list(data[key]) : (data[key] ?? { count: undefined })),
  valueForKeyPath: path => path.split('.').reduce((value, key) => value?.[key], data)
})
const list = items => ({ count: items.length, objectAtIndex: i => wrap(items[i]) })

function runScript({ after = 3, before = 3, events = [], legacy = false } = {}) {
  let status = before
  const answer = () => (status = after)
  const store = {
    eventsMatchingPredicate: () => list(events),
    predicateForEventsWithStartDateEndDateCalendars: (start, end) => ({ end, start }),
    ...(legacy
      ? { requestAccessToEntityTypeCompletion: answer }
      : { requestFullAccessToEventsWithCompletion: answer })
  }
  const $ = Object.assign(() => null, {
    EKEventStore: { alloc: { init: store }, authorizationStatusForEntityType: () => status },
    NSDate: { dateWithTimeIntervalSince1970: seconds => seconds }
  })
  const context = vm.createContext({ $, ObjC: { import: () => {}, unwrap: value => value }, delay: () => {} })

  vm.runInContext(READ_EVENTS, context)

  return JSON.parse(context.run(['1000', '2000']))
}

const event = over => ({
  allDay: 0,
  calendar: { calendarIdentifier: 'c1', title: 'Work' },
  calendarItemIdentifier: 'e1',
  endDate: { timeIntervalSince1970: 1600 },
  location: null,
  startDate: { timeIntervalSince1970: 1500 },
  status: 1,
  title: 'Call',
  ...over
})

test('the script reads events and leaves out canceled and declined ones', () => {
  const { events, status } = runScript({
    events: [
      event(),
      event({ status: 3 }),
      event({ attendees: [{ currentUser: false, participantStatus: 3 }, { currentUser: true, participantStatus: 3 }] }),
      event({ attendees: [{ currentUser: false, participantStatus: 3 }], title: 'Somebody else declined' })
    ]
  })

  assert.equal(status, 'ok')
  assert.deepEqual(events.map(e => e.title), ['Call', 'Somebody else declined'])
  assert.deepEqual(events[0], {
    allDay: false, calendar: 'Work', calendarId: 'c1', endMs: 1_600_000, id: 'e1', location: '', startMs: 1_500_000, title: 'Call'
  })
})

test('the script asks once, on old and new macOS, and reports a refusal', () => {
  assert.equal(runScript({ before: 0 }).status, 'ok')
  assert.equal(runScript({ before: 0, legacy: true }).status, 'ok')
  assert.equal(runScript({ after: 2, before: 0 }).status, 'denied')
  assert.equal(runScript({ before: 2 }).status, 'denied')
})

test('events come back sorted, the range goes to the script in seconds', async () => {
  let args
  const execFile = (_file, argv, _options, done) => {
    args = argv
    done(null, JSON.stringify({ events: [{ endMs: 9, startMs: 5, title: 'b' }, { endMs: 9, startMs: 1, title: 'a' }], status: 'ok' }))
  }
  const result = await readCalendarForIpc(range, { execFile, platform: 'darwin' })

  assert.deepEqual(result.events.map(e => e.title), ['a', 'b'])
  assert.deepEqual(args.slice(-2), ['1000', '2000'])
})

test('failures are reported, never thrown; other systems and bad ranges run nothing', async () => {
  const failing = (_f, _a, _o, done) => done(Object.assign(new Error('x'), { code: 1 }), '', 'execution error: boom\n')
  const never = () => assert.fail('must not run')

  assert.deepEqual(await readCalendarForIpc(range, { execFile: failing, platform: 'darwin' }), {
    error: 'execution error: boom', status: 'error'
  })
  assert.equal((await readCalendarForIpc(range, { execFile: never, platform: 'linux' })).status, 'error')
  assert.equal((await readCalendarForIpc({ endMs: 1, startMs: 2 }, { execFile: never, platform: 'darwin' })).status, 'error')
  assert.equal((await readCalendarForIpc(null, { execFile: never, platform: 'darwin' })).status, 'error')
})

test('the Mac app declares why it needs the calendar (macOS refuses without it)', () => {
  assert.ok(build.mac.extendInfo.NSCalendarsFullAccessUsageDescription)
  assert.ok(build.mac.extendInfo.NSCalendarsUsageDescription)
})
