import email, email.policy, pathlib, re
for f in sorted(pathlib.Path.home().glob("Library/Mail/V*/*/Drafts.mbox/*/Data/Messages/*.emlx"),key=lambda p:int(p.stem.split(".")[0])):
    raw=f.read_bytes(); n,rest=raw.split(b"\n",1); m=email.message_from_bytes(rest[:int(n)],policy=email.policy.default)
    parts={p.get_content_type():p.get_content() for p in m.walk() if p.get_content_maintype()=="text"}
    print("DRAFT",f.stem,m["Subject"],"| reply-to-id:",m["In-Reply-To"],"| to:",m["To"],"| cc:",m["Cc"]); print("   plain:",repr(parts.get("text/plain","")[:300])); print("   html:",repr(re.sub(r"(?s)<head>.*?</head>","",parts.get("text/html",""))[-500:]))
