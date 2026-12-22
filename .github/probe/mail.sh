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
D='subject="",to=[],cc=[],reply_all=False'
echo "== reply1"; P "ask_mail('draft',reply_to=4,body='Первый ответ.\\n\\nСпасибо',$D)" 2>&1 | tail -12
echo "== replyall"; P "ask_mail('draft',reply_to=6,body='Ответ всем',subject='',to=[],cc=[],reply_all=True)" 2>&1 | tail -12
echo "== reply-again"; P "ask_mail('draft',reply_to=4,body='Второй ответ',$D)" 2>&1 | tail -12
echo "== new"; P 'ask_mail("draft",reply_to=None,reply_all=False,subject="Новое письмо",body="Раз\n\nДва",to=["b@example.com"],cc=["c@example.com"])' 2>&1 | tail -12
echo "== missing"; P "ask_mail('read',id=999)" 2>&1 | tail -2
j fallbackparts 'const M=Application("Mail"); const m=M.mailboxes.byName("Probe").messages.byId(4); JSON.stringify([m.replyTo(), M.extractAddressFrom(m.replyTo())])'
sleep 4; python3 .github/probe/drafts.py
