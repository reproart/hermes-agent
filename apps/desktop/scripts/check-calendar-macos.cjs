'use strict'

/**
 * Runs the calendar script on the Mac it is started on (CI: .github/workflows/calendar-macos.yml).
 * With access, a test event is added, read back through the app's own code and removed. Without
 * access the script must still finish and say so.
 */

const assert = require('node:assert/strict')
const { execFile, execFileSync } = require('node:child_process')
const path = require('node:path')

const { readCalendarForIpc } = require('../electron/calendar.cjs')

const AGENT_READ = `
import json, sys
from plugins.apple_calendar.script import read_events
print(json.dumps([event["title"] for event in read_events(float(sys.argv[1]), float(sys.argv[2]))]))
`

const TITLE = 'Hermes calendar check'

const jxa = source => execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', source], { encoding: 'utf8' }).trim()

const ADD = `
ObjC.import('EventKit')
const store = $.EKEventStore.alloc.init
const event = $.EKEvent.eventWithEventStore(store)
event.title = ${JSON.stringify(TITLE)}
event.startDate = $.NSDate.dateWithTimeIntervalSinceNow(3600)
event.endDate = $.NSDate.dateWithTimeIntervalSinceNow(7200)
event.calendar = store.defaultCalendarForNewEvents
const error = Ref()
store.saveEventSpanCommitError(event, 0, true, error) ? ObjC.unwrap(event.eventIdentifier) : ''
`

const remove = id => `
ObjC.import('EventKit')
const store = $.EKEventStore.alloc.init
store.removeEventSpanCommitError(store.eventWithIdentifier(${JSON.stringify(id)}), 0, true, Ref())
`

async function main() {
  const range = { endMs: Date.now() + 86_400_000, startMs: Date.now() - 86_400_000 }
  const first = await readCalendarForIpc(range, { execFile })

  console.log('first read:', first.status, first.error ?? '', first.events?.length ?? '')
  assert.notEqual(first.status, 'error')

  if (first.status !== 'ok') return

  const id = jxa(ADD)

  console.log('test event:', id ? 'added' : 'this Mac has no calendar to write to')
  if (!id) return

  try {
    const { events } = await readCalendarForIpc(range, { execFile })
    const found = events.find(event => event.title === TITLE)

    console.log('read back:', found)
    assert.ok(found && !found.allDay && found.calendar && found.endMs - found.startMs === 3_600_000)

    // The agent's tool reads the same calendar from Python.
    const agent = execFileSync('python3', ['-c', AGENT_READ, String(range.startMs / 1000), String(range.endMs / 1000)], {
      cwd: path.resolve(__dirname, '../../..'),
      encoding: 'utf8'
    })

    console.log('the agent reads:', agent.trim())
    assert.ok(JSON.parse(agent).includes(TITLE))
  } finally {
    jxa(remove(id))
  }
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
