set +e
sw_vers
T=$RUNNER_TEMP
curl -sSLo $T/g.jar https://repo1.maven.org/maven2/com/icegreen/greenmail-standalone/2.1.8/greenmail-standalone-2.1.8.jar
java -Dgreenmail.setup.test.smtp -Dgreenmail.setup.test.imap -Dgreenmail.verbose -Dgreenmail.users=test:secret@example.com -Dgreenmail.users.login=local_part -jar $T/g.jar > $T/g.log 2>&1 &
sleep 8; python3 .github/probe/server.py send; tail -3 $T/g.log
try() { echo "== $1"; n=$1; shift; perl -e 'alarm 45; exec @ARGV' "$@" 2>&1 | head -c 2500; echo " [rc ${PIPESTATUS[0]}] $SECONDS s"; screencapture -x "$T/$n.png"; }
j() { try "$1" osascript -l JavaScript -e "$2"; }
N='M.imapAccounts[0]'
j account 'const M=Application("Mail"); M.launch(); delay(4); const a=M.ImapAccount({name:"Test",userName:"test",password:"secret",serverName:"127.0.0.1",emailAddresses:["test@example.com"],fullName:"Test"}); M.imapAccounts.push(a); delay(1); JSON.stringify(M.imapAccounts[0].properties())'
for kv in 'port=3143' 'usesSsl=false' 'authentication="password"' 'password="secret"' 'enabled=true'; do j "set-${kv%%=*}" "const M=Application('Mail'); $N.$kv; JSON.stringify(1)"; done
j props "const M=Application('Mail'); JSON.stringify($N.properties())"
W='for (let i=0;i<10 && M.inbox.messages.length<3;i++) { M.checkForNewMail(); delay(2) } JSON.stringify({n:M.inbox.messages.length, boxes:M.imapAccounts[0].mailboxes.name()})'
j wait1 "const M=Application('Mail'); $W"
osascript -e 'quit app "Mail"'; sleep 3
j wait2 "const M=Application('Mail'); M.activate(); delay(6); $W"
grep -c "Handling new client connection imap" $T/g.log; lsof -nP -iTCP -a -c Mail | head
P() { PYTHONPATH=. python3 -c "from plugins.apple_mail.script import ask_mail
import json
r=$1
print(json.dumps(r,ensure_ascii=False,indent=1))"; }
echo "== list"; P 'ask_mail("list",since="2026-01-01T00:00:00Z",limit=5)' 2>&1 | tail -45; echo $SECONDS
echo "== search"; P 'ask_mail("list",since="2026-01-01T00:00:00Z",limit=5,query="договор",unread_only=True)' 2>&1 | tail -12; echo $SECONDS
echo "== read"; P 'ask_mail("read",id=ask_mail("list",since="2026-01-01T00:00:00Z",limit=5,query="Аня")["messages"][0]["id"])' 2>&1 | tail -25; echo $SECONDS
grep -iE "imap|login" $T/g.log | tail -25 | cut -c1-220
j reply 'const M=Application("Mail"); const m=M.inbox.messages.whose({subject:{_contains:"Договор"}})[0]; const r=M.reply(m,{openingWindow:true,replyToAll:false}); delay(2); const before=r.content(); r.content="Мой ответ.\n\nСпасибо"; delay(1); const after=r.content(); r.save(); delay(3); JSON.stringify({before,after,s:r.subject(),to:r.toRecipients.address()})'
j replyhidden 'const M=Application("Mail"); const m=M.inbox.messages.whose({subject:{_contains:"Встреча"}})[0]; const r=M.reply(m,{openingWindow:false,replyToAll:true}); delay(2); const before=r.content(); r.content="Скрытый ответ.\n\n"+before; delay(1); const after=r.content(); r.save(); delay(3); JSON.stringify({before,after,s:r.subject(),to:r.toRecipients.address(),cc:r.ccRecipients.address()})'
echo "== draft"; P 'ask_mail("draft",subject="Новое письмо",body="Раз\n\nДва",to=["b@example.com"],cc=["c@example.com"])' 2>&1 | tail -12; echo $SECONDS
sleep 10; echo "== server"; python3 .github/probe/server.py show
