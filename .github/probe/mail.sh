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
j reply 'const M=Application("Mail"); const m=M.mailboxes.byName("Probe").messages.whose({subject:{_contains:"Договор"}})[0]; const r=M.reply(m,{openingWindow:true,replyToAll:false}); for (let i=0;i<10 && !r.content();i++) delay(0.5); const before=r.content(); r.content="Мой ответ.\n\nСпасибо"; delay(1); const after=r.content(); r.save(); delay(3); JSON.stringify({before,after,s:r.subject(),to:r.toRecipients.address()})'
j replyhidden 'const M=Application("Mail"); const m=M.mailboxes.byName("Probe").messages.whose({subject:{_contains:"Встреча"}})[0]; const r=M.reply(m,{openingWindow:false,replyToAll:true}); for (let i=0;i<10 && !r.content();i++) delay(0.5); const before=r.content(); r.content="Скрытый ответ.\n\n"+before; delay(1); const after=r.content(); r.save(); delay(3); JSON.stringify({before,after,s:r.subject(),to:r.toRecipients.address(),cc:r.ccRecipients.address()})'
echo "== draft"; P 'ask_mail("draft",subject="Новое письмо",body="Раз\n\nДва",to=["b@example.com"],cc=["c@example.com"])' 2>&1 | tail -12
sleep 4
for f in $(find ~/Library/Mail -path "*rafts*" -name "*.emlx" | tr ' ' '?'); do echo "--- $f"; head -c 1800 $f; done
