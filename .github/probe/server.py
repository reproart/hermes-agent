import smtplib,sys,imaplib,email,email.policy,email.utils
from email.message import EmailMessage
def send():
    for i,(who,subj,body) in enumerate([("Аня <anya@example.com>","Договор до пятницы","Привет!\nПодпиши договор до пятницы.\nАня"),("News <news@example.com>","Weekly news","Nothing"),("Борис <boris@example.com>","Встреча","Когда удобно?")]):
        m=EmailMessage(); m["From"]=who; m["To"]="test@example.com"; m["Cc"]="team@example.com"; m["Subject"]=subj; m["Message-ID"]=f"<m{i}@example.com>"; m["Date"]=email.utils.localtime()
        m.set_content(body)
        if i==0: m.add_attachment(b"x",maintype="application",subtype="pdf",filename="Договор.pdf")
        if i==2: m.add_alternative("<p>Когда <b>удобно</b>?</p>",subtype="html")
        c=imaplib.IMAP4("127.0.0.1",3143); c.login("test","secret"); print(c.append("INBOX",None,None,m.as_bytes(policy=email.policy.SMTP))); c.logout()
def show():
    c=imaplib.IMAP4("127.0.0.1",3143); c.login("test","secret")
    for b in c.list()[1]:
        name=b.decode().split(' "." ')[-1]; n=int(c.select(name)[1][0]); print("BOX",name,n)
        if "INBOX" in name.upper() and "raft" not in name: continue
        for i in range(1,n+1): print(c.fetch(str(i),"(FLAGS BODY[])")[1][0][1].decode()[:1800]); print("--")
send() if sys.argv[1]=="send" else show()
