set +e
sw_vers
T=$RUNNER_TEMP
try() { echo "== $1"; n=$1; shift; perl -e 'alarm 45; exec @ARGV' "$@" 2>&1 | head -c 2500; echo " [rc ${PIPESTATUS[0]}] $SECONDS s"; screencapture -x "$T/$n.png"; }
j() { try "$1" osascript -l JavaScript -e "$2"; }
j box 'const M=Application("Mail"); M.launch(); delay(4); M.mailboxes.push(M.Mailbox({name:"Probe"})); delay(1); for (const n of [1,2,3]) { const m=M.OutgoingMessage({subject:"Seed"+n,content:"seed",visible:false}); M.outgoingMessages.push(m); m.save(); delay(1) } delay(1); const P=M.mailboxes.byName("Probe"); for (let i=0;i<9 && M.draftsMailbox.messages.length;i++) { M.move(M.draftsMailbox.messages[0],{to:P}); delay(1) } JSON.stringify(P.messages.subject())'
osascript -e 'quit app "Mail"'; sleep 3; pkill -x Mail; sleep 1
find ~/Library/Mail -name "*.emlx" -o -name "*.mbox" -o -name "Envelope*"
python3 .github/probe/seed.py
j index 'const M=Application("Mail"); M.launch(); for (let i=0;i<14;i++) { delay(2); try { if (M.mailboxes.byName("Probe").messages.length>2) break } catch(e){} } JSON.stringify({boxes:M.mailboxes.name(), s:M.mailboxes.byName("Probe").messages.subject()})'
sed 's/Mail\.inbox\.messages/Mail.mailboxes.byName("Probe").messages/g' plugins/apple_mail/script.py > plugins/apple_mail/script_probe.py
P() { PYTHONPATH=. python3 -c "from plugins.apple_mail.script_probe import ask_mail
import json
r=$1
print(json.dumps(r,ensure_ascii=False,indent=1))"; echo "$SECONDS s"; }
echo "== list"; P 'ask_mail("list",since="2026-01-01T00:00:00Z",limit=5)' 2>&1 | tail -45
echo "== search"; P 'ask_mail("list",since="2026-01-01T00:00:00Z",limit=5,query="договор",unread_only=True)' 2>&1 | tail -14
echo "== read"; P 'ask_mail("read",id=ask_mail("list",since="2026-01-01T00:00:00Z",limit=5,query="Аня")["messages"][0]["id"])' 2>&1 | tail -25
a() { try "$1" osascript -e "tell application \"Mail\"
set m to first message of mailbox \"Probe\" whose subject contains \"Договор\"
$2
end tell"; }
a A-content 'set r to reply m without opening window
delay 1
set content of r to "A-текст"
delay 1
save r
delay 2'
a B-para 'set r to reply m with opening window
delay 2
tell content of r to make new paragraph at beginning with data "B-текст"
delay 1
save r
delay 2'
a C-html 'set r to reply m without opening window
delay 1
set html content of r to "<p>C-текст</p>"
delay 1
save r
delay 2'
a D-props 'set r to reply m without opening window
delay 1
set properties of r to {content:"D-текст"}
set visible of r to true
delay 1
save r
delay 2'
a E-late 'set r to make new outgoing message with properties {subject:"E", content:"first"}
delay 1
set content of r to "E-текст"
save r
delay 2'
a F-mailto 'mailto "mailto:anya@example.com?subject=Re%3A%20F&body=F-%D1%82%D0%B5%D0%BA%D1%81%D1%82&In-Reply-To=%3Cm0%40example.com%3E&References=%3Cm0%40example.com%3E"
delay 3
save outgoing message 1
delay 2'
a G-before 'set r to reply m with opening window
set content of r to "G-текст"
delay 2
save r
delay 2'
osascript -e 'tell application "Mail" to get properties of outgoing message 1' | head -c 800
sdef /System/Applications/Mail.app | grep -n -A40 'class name="outgoing message"' | head -60
sleep 3; python3 .github/probe/drafts.py
