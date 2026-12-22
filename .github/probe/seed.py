"""Put test letters into the local mailbox "Probe" as files; Mail indexes them when its index is gone."""
import email.policy, email.utils, pathlib, sys
from email.message import EmailMessage
box=next(pathlib.Path.home().glob("Library/Mail/V*/*/Probe.mbox")); inner=[p for p in box.iterdir() if p.is_dir() and len(p.name)==36]
print(box, inner)
if not inner:
    import uuid; inner=[box/str(uuid.uuid4()).upper()]
d=inner[0]/"Data"/"Messages"; d.mkdir(parents=True,exist_ok=True)
for i,(who,subj,body) in enumerate([("Аня <anya@example.com>","Договор до пятницы","Привет!\nПодпиши договор до пятницы.\nАня"),("News <news@example.com>","Weekly news","Nothing"),("Борис <boris@example.com>","Встреча","Когда удобно?")]):
    m=EmailMessage(); m["From"]=who; m["To"]="test@example.com"; m["Cc"]="team@example.com"; m["Subject"]=subj; m["Message-ID"]=f"<m{i}@example.com>"; m["Date"]=email.utils.localtime()
    m.set_content(body)
    if i==0: m.add_attachment(b"x",maintype="application",subtype="pdf",filename="Договор.pdf")
    if i==2: m.add_alternative("<p>Когда <b>удобно</b>?</p>",subtype="html")
    raw=m.as_bytes(policy=email.policy.SMTP.clone(linesep="\n")); flags=1 if i==1 else 0
    import time
    (d/f"{100+i}.emlx").write_bytes(str(len(raw)).encode().ljust(11)+b"\n"+raw+f'<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n<key>date-received</key><integer>{int(time.time())-i*60}</integer>\n<key>flags</key><integer>{flags}</integer>\n</dict>\n</plist>\n'.encode())
