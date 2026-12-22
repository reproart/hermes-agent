"""Runs this plugin against the real Mail app: ``python -m plugins.apple_mail.check_macos``.

For a throwaway machine only (see .github/workflows/apple-mail-macos.yml): it rewrites Mail's own files. An account
cannot be set up there without a person, so three letters are put into a local mailbox that stands in for the inbox.
"""

from __future__ import annotations

import email
import email.policy
import email.utils
import json
import os
import plistlib
import sqlite3
import subprocess
import sys
import tempfile
import time
from email.message import EmailMessage
from pathlib import Path

from plugins.apple_mail import script, tool

LETTERS = (
    ("Аня <anya@example.com>", "Договор до пятницы", "Привет!\nПодпиши договор до пятницы.\nАня", False),
    ("News <news@example.com>", "Weekly news", "Nothing", True),
    ("Борис <boris@example.com>", "Встреча", "Когда удобно?", False),
)

MAKE_SEEDS = """
const M = Application('Mail'); M.launch(); delay(4)
M.mailboxes.push(M.Mailbox({ name: 'Probe' })); delay(1)
for (let n = 0; n < 3; n++) { const m = M.OutgoingMessage({ subject: 'Seed', content: 'seed' }); M.outgoingMessages.push(m); m.save(); delay(1) }
const box = M.mailboxes.byName('Probe')
for (let i = 0; i < 9 && M.draftsMailbox.messages.length; i++) { M.move(M.draftsMailbox.messages[0], { to: box }); delay(1) }
delay(1)
"""
WAIT_FOR_LETTERS = """
const M = Application('Mail'); M.launch()
for (let i = 0; i < 20; i++) { delay(1); try { if (M.mailboxes.byName('Probe').messages.length === 3) break } catch (e) {} }
"""


def osascript(source: str) -> None:
    subprocess.run(["/usr/bin/osascript", "-l", "JavaScript", "-e", source], stdin=subprocess.DEVNULL, check=True, timeout=60)


def mail_root() -> Path:
    return next(Path.home().glob("Library/Mail/V*"))


def rewrite_seeds() -> None:
    files = sorted(mail_root().glob("*/Probe.mbox/*/Data/Messages/*.emlx"))
    db = sqlite3.connect(mail_root() / "MailData" / "Envelope Index")
    for i, (sender, subject, body, is_read) in enumerate(LETTERS):
        letter = EmailMessage()
        letter["From"], letter["To"], letter["Cc"] = sender, "me@example.com", "team@example.com"
        letter["Subject"], letter["Message-ID"], letter["Date"] = subject, f"<m{i}@example.com>", email.utils.localtime()
        letter.set_content(body)
        if i == 0:
            letter.add_attachment(b"x", maintype="application", subtype="pdf", filename="Договор.pdf")
        raw = letter.as_bytes(policy=email.policy.SMTP.clone(linesep="\n"))
        at = int(time.time()) - i * 60
        flags = (8623685697 & ~0x41) | int(is_read)  # as Mail stores its own letters, without "draft"
        files[i].write_bytes(str(len(raw)).encode().ljust(10) + b"\n" + raw + plistlib.dumps({"date-received": at, "flags": flags}))
        name, address = email.utils.parseaddr(sender)
        sender_row = db.execute("insert into addresses(address, comment) values (?, ?)", (address, name)).lastrowid
        subject_row = db.execute("insert into subjects(subject) values (?)", (subject,)).lastrowid
        db.execute(
            "update messages set sender=?, subject=?, subject_prefix='', flags=?, read=?, type=0, size=?, date_received=?, date_sent=? where ROWID=?",
            (sender_row, subject_row, flags, int(is_read), len(raw), at, at, int(files[i].stem.split(".")[0])),
        )
    db.commit()
    db.close()


def drafts() -> dict:
    """Subject → the saved draft, read from Mail's files."""
    found = {}
    for path in mail_root().glob("*/Drafts.mbox/*/Data/Messages/*.emlx"):
        size, rest = path.read_bytes().split(b"\n", 1)
        draft = email.message_from_bytes(rest[: int(size)], policy=email.policy.default)
        draft.text = "".join(p.get_content() for p in draft.walk() if p.get_content_maintype() == "text")
        found[draft["Subject"]] = draft
    return found


def ask(**args) -> dict:
    answer = json.loads(tool.handle_mail(args))
    print(json.dumps(args, ensure_ascii=False), "→", json.dumps(answer, ensure_ascii=False, indent=1), flush=True)
    return answer


def main() -> None:
    if os.environ.get("GITHUB_ACTIONS") != "true":
        sys.exit("Only for a throwaway GitHub machine: this rewrites the files of the Mail app.")
    os.environ["HERMES_HOME"] = tempfile.mkdtemp()
    osascript(MAKE_SEEDS)
    subprocess.run(["osascript", "-e", 'quit app "Mail"'], stdin=subprocess.DEVNULL, check=False)
    time.sleep(3)
    rewrite_seeds()
    osascript(WAIT_FOR_LETTERS)
    script.SCRIPT = script.SCRIPT.replace("Mail.inbox.messages", "Mail.mailboxes.byName('Probe').messages")

    listed = ask(action="list")["messages"]
    assert [m["subject"] for m in listed] == [subject for _, subject, _, _ in LETTERS]
    assert [m["unread"] for m in listed] == [True, False, True]
    assert listed[0]["link"] == "message://%3Cm0@example.com%3E"
    contract, _, meeting = (m["id"] for m in listed)
    assert [m["id"] for m in ask(action="list", query="договор", unread_only=True)["messages"]] == [contract]

    assert len(ask(action="list", new_only=True, limit=2)["messages"]) == 2
    assert [m["id"] for m in ask(action="list", new_only=True)["messages"]] == [meeting]
    assert ask(action="list", new_only=True)["messages"] == []

    read = ask(action="read", message_id=contract)
    assert read["body"] == LETTERS[0][2] and read["attachments"] == ["Договор.pdf"] and read["to"] == ["me@example.com"]
    assert "error" in ask(action="read", message_id=999)

    ask(action="draft", reply_to=contract, body="Подпишу завтра.\n\nСпасибо")
    ask(action="draft", reply_to=meeting, reply_all=True, body="Мне удобно в среду")
    ask(action="draft", subject="Новое письмо", to=["b@example.com"], cc=["c@example.com"], body="Раз\n\nДва")
    time.sleep(4)
    saved = drafts()
    reply, to_all, new = saved["Re: Договор до пятницы"], saved["Re: Встреча"], saved["Новое письмо"]
    assert reply["In-Reply-To"] == "<m0@example.com>" and "anya@example.com" in reply["To"] and not reply["Cc"]
    assert "Подпишу завтра." in reply.text and "Подпиши договор" in reply.text
    assert to_all["In-Reply-To"] == "<m2@example.com>" and "team@example.com" in to_all["Cc"] and "в среду" in to_all.text
    assert new["To"] == "b@example.com" and new["Cc"] == "c@example.com" and "Раз" in new.text and "Два" in new.text
    print("OK")


if __name__ == "__main__":
    main()
