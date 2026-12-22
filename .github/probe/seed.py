"""Turn the seeds Mail made itself into ordinary incoming letters: replace their files and their rows in the index."""
import email.policy, email.utils, pathlib, sqlite3, time
from email.message import EmailMessage
root=next(pathlib.Path.home().glob("Library/Mail/V*")); files=sorted(root.glob("*/Probe.mbox/*/Data/Messages/*.emlx")); print(files)
db=sqlite3.connect(root/"MailData"/"Envelope Index")
print(db.execute("select sql from sqlite_master where name='messages'").fetchone()[0][:1500])
print([r[0] for r in db.execute("select name from sqlite_master where type='trigger'")][:20])
db.row_factory=sqlite3.Row
print([dict(r) for r in db.execute("select * from messages")][:1])
for i,(who,subj,body) in enumerate([("Аня <anya@example.com>","Договор до пятницы","Привет!\nПодпиши договор до пятницы.\nАня"),("News <news@example.com>","Weekly news","Nothing"),("Борис <boris@example.com>","Встреча","Когда удобно?")]):
    m=EmailMessage(); m["From"]=who; m["To"]="test@example.com"; m["Cc"]="team@example.com"; m["Subject"]=subj; m["Message-ID"]=f"<m{i}@example.com>"; m["Date"]=email.utils.localtime()
    m.set_content(body)
    if i==0: m.add_attachment(b"x",maintype="application",subtype="pdf",filename="Договор.pdf")
    if i==2: m.add_alternative("<p>Когда <b>удобно</b>?</p>",subtype="html")
    raw=m.as_bytes(policy=email.policy.SMTP.clone(linesep="\n")); read=1 if i==1 else 0; flags=(8623685697 & ~0x41) | read
    f=files[i]; row=int(f.stem.split(".")[0]); now=int(time.time())
    f.write_bytes(str(len(raw)).encode().ljust(10)+b"\n"+raw+f'<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n<key>date-received</key><integer>{now-i*60}</integer>\n<key>flags</key><integer>{flags}</integer>\n</dict>\n</plist>\n'.encode())
    name,addr=email.utils.parseaddr(who)
    try:
        a=db.execute("insert into addresses(address,comment) values(?,?)",(addr,name)).lastrowid
        b=db.execute("insert into subjects(subject) values(?)",(subj,)).lastrowid
        db.execute("update messages set sender=?,subject=?,subject_prefix='',flags=?,read=?,type=0,size=?,date_received=?,date_sent=? where ROWID=?",(a,b,flags,read,len(raw),now-i*60,now-i*60,row)); db.commit()
    except Exception as e: print("SQL",repr(e))
print([tuple(r) for r in db.execute("select ROWID,sender,subject,flags,read from messages")])
