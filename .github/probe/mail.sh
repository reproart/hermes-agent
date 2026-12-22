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
ls -la ~/Library/Mail ~/Library/Mail/V* 2>&1 | head -30
screencapture -x "$RUNNER_TEMP/s.png"; ls -la "$RUNNER_TEMP/s.png"
