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

// What the agent's `add` saves, with everything it can set. The question to the user is answered here.
const AGENT_ADD = `
import json, sys, time
from datetime import datetime, timedelta
from plugins.apple_calendar import script, tool
from tools import approval
asked = []
approval.confirm_with_user = lambda details, question: asked.append(details) or "accept"
start = (datetime.now() + timedelta(days=2)).replace(hour=10, minute=0, second=0, microsecond=0)
def call(**args): return json.loads(tool.handle_calendar({"action": "add", **args}))
timed = call(title="Hermes агент", start=start.strftime("%Y-%m-%d %H:%M"), location="Zoom", notes="a\\nb", alert_minutes=15, repeat="weekly", repeat_until=(start + timedelta(days=15)).strftime("%Y-%m-%d"))
days = call(title="Hermes days", start=start.strftime("%Y-%m-%d"), end=(start + timedelta(days=1)).strftime("%Y-%m-%d"))
again = call(title="Hermes days", start=start.strftime("%Y-%m-%d"))
day = start.replace(hour=0)
events = [e for e in script.read_events(day.timestamp(), (day + timedelta(days=30)).timestamp()) if e["title"].startswith("Hermes ")]
print(json.dumps({"timed": timed, "days": days, "again": again, "asked": asked, "events": events, "start": start.timestamp() * 1000}, ensure_ascii=False))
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

    const wrote = JSON.parse(
      execFileSync('python3', ['-c', AGENT_ADD], { cwd: path.resolve(__dirname, '../../..'), encoding: 'utf8' })
    )

    console.log('the agent adds:', JSON.stringify(wrote, null, 1))
    assert.ok(wrote.timed.added && wrote.days.added && /already/.test(wrote.again.error))
    assert.equal(wrote.asked.length, 2)
    const timed = wrote.events.filter(event => event.title === 'Hermes агент')
    const whole = wrote.events.filter(event => event.title === 'Hermes days')

    // Weekly until the 15th day after: three times.
    assert.equal(timed.length, 3)
    assert.ok(timed[0].startMs === wrote.start && timed[0].endMs - timed[0].startMs === 3_600_000)
    assert.ok(timed[0].location === 'Zoom' && !timed[0].allDay)
    assert.equal(whole.length, 1)
    assert.ok(whole[0].allDay && whole[0].endMs - whole[0].startMs > 86_400_000)
  } finally {
    jxa(remove(id))
  }
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
