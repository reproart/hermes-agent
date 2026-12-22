set +e
sw_vers
try() { echo "== $1"; shift; perl -e 'alarm 40; exec @ARGV' "$@" 2>&1 | head -c 1500; echo " [rc ${PIPESTATUS[0]}]"; }
j() { try "$1" osascript -l JavaScript -e "$2"; }
j launch 'const M=Application("Mail"); M.launch(); delay(6); JSON.stringify({v:M.version(),run:M.running()})'
j accounts 'const M=Application("Mail"); JSON.stringify(M.accounts().map(a=>a.name()))'
j mkbox 'const M=Application("Mail"); const b=M.Mailbox({name:"Probe"}); M.mailboxes.push(b); JSON.stringify(M.mailboxes().map(x=>x.name()))'
j mkaccount 'const M=Application("Mail"); const a=M.ImapAccount({name:"Test",userName:"test",password:"secret",serverName:"127.0.0.1",emailAddresses:["test@example.com"],fullName:"Test"}); M.imapAccounts.push(a); JSON.stringify(M.accounts().map(a=>a.name()))'
j compose 'const M=Application("Mail"); const m=M.OutgoingMessage({subject:"Привет",content:"Строка 1\n\nСтрока 2",visible:false}); M.outgoingMessages.push(m); m.toRecipients.push(M.ToRecipient({address:"a@example.com"})); m.save(); delay(2); JSON.stringify({id:m.id(),s:m.subject(),c:m.content(),n:M.outgoingMessages.length})'
j drafts 'const M=Application("Mail"); const d=M.draftsMailbox; JSON.stringify({n:d.messages.length,s:d.messages.subject()})'
j inbox 'const M=Application("Mail"); JSON.stringify({n:M.inbox.messages.length})'
j reply 'const M=Application("Mail"); const d=M.draftsMailbox.messages[0]; const r=M.reply(d,{openingWindow:true}); delay(3); const before=r.content(); r.content="Мой ответ\n\n"+before; delay(1); r.save(); delay(2); JSON.stringify({before, after:r.content(), s:r.subject(), to:r.toRecipients.address(), n:M.draftsMailbox.messages.length})'
j replyhidden 'const M=Application("Mail"); const d=M.draftsMailbox.messages[0]; const r=M.reply(d,{openingWindow:false}); delay(3); const before=r.content(); r.content="Скрытый ответ\n\n"+before; r.save(); delay(2); JSON.stringify({before, after:r.content(), s:r.subject(), n:M.draftsMailbox.messages.length, all:M.draftsMailbox.messages.subject(), last:M.draftsMailbox.messages[0].content()})'
j whose 'const M=Application("Mail"); const q=M.draftsMailbox.messages.whose({_and:[{dateReceived:{_greaterThan:new Date(Date.now()-864e5)}},{subject:{_contains:"Привет"}}]}); JSON.stringify({ids:q.id(),d:q.dateReceived().map(String)})'
PYTHONPATH=. python3 -c 'from plugins.apple_mail.script import ask_mail; print(ask_mail("list",since="2026-01-01T00:00:00Z",limit=5)); print(ask_mail("draft",subject="Т",body="Т",to=["b@example.com"],cc=[]))
try: ask_mail("read",id=5)
except Exception as e: print(repr(e))'
ls -la ~/Library/Mail ~/Library/Mail/V* 2>&1 | head -30
screencapture -x "$RUNNER_TEMP/s.png"; ls -la "$RUNNER_TEMP/s.png"
