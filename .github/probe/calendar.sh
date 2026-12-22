# What macOS answers when a launchd job (like the messaging gateway) asks for the calendar.
W=$HOME/calprobe; mkdir -p $W ~/Library/LaunchAgents; PY=$(command -v python3); echo "python: $PY"
cat > $W/ask.js <<'J'
ObjC.import('EventKit')
function run() {
  const st = () => Number($.EKEventStore.authorizationStatusForEntityType(0))
  const before = st(); const s = $.EKEventStore.alloc.init; let e = ''
  try { s.requestFullAccessToEventsWithCompletion($()) } catch (x) { e = String(x) }
  const t = Date.now(); while (Date.now() - t < 12000 && st() === before) delay(0.5)
  return 'before ' + before + ' after ' + st() + ' ' + e
}
J
cat > $W/ask.py <<P
import subprocess
r=subprocess.run(['/usr/bin/osascript','-l','JavaScript','$W/ask.js'],capture_output=True,text=True)
open('$W/out.txt','w').write(repr((r.returncode,r.stdout,r.stderr)))
P
cat > ~/Library/LaunchAgents/probe.cal.plist <<P
<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>Label</key><string>probe.cal</string><key>ProgramArguments</key><array><string>$PY</string><string>$W/ask.py</string></array><key>RunAtLoad</key><true/></dict></plist>
P
launchctl managername; launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/probe.cal.plist; sleep 22
cat $W/out.txt; echo
screencapture -x $W/shot.png || true
log show --last 1m --style compact --predicate 'subsystem == "com.apple.TCC"' | grep -v Avocado | grep -iE 'python|osascript|usage desc|Prompting for|would prompt|requires' | cut -c1-520 | head -30
