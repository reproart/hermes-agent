"""The one script that talks to Mail, and the call that runs it.

Mail is asked through ``osascript``, which ships with macOS, so accounts and passwords stay in Mail. The request is
passed as a JSON argument and never becomes part of the script. macOS asks the user once whether Hermes may control Mail.
"""

from __future__ import annotations

import json
import subprocess
from typing import Any, Dict

TIMEOUT_SECONDS = 90  # a large inbox answers slowly, and the first call may wait for the permission prompt


class MailError(ValueError):
    """A problem the model can act on; the message is shown to it."""


# Every property read is an Apple event, so the list first asks for ids and dates in bulk and reads the rest only for
# the messages it returns.
SCRIPT = r"""
function run(argv) {
  const ask = JSON.parse(argv[0])
  const Mail = Application('Mail')
  return JSON.stringify(ACTIONS[ask.action](Mail, ask))
}

const safe = (read, fallback) => { try { const v = read(); return v === undefined ? fallback : v } catch (e) { return fallback } }

function view(m) {
  return {
    id: m.id(),
    subject: safe(() => m.subject(), ''),
    from: safe(() => m.sender(), ''),
    received: safe(() => m.dateReceived().toISOString(), null),
    unread: !safe(() => m.readStatus(), true),
    account: safe(() => m.mailbox().account().name(), ''),
    message_id: safe(() => m.messageId(), '')
  }
}

const allowed = (message, accounts) => accounts.length === 0 || accounts.includes(message.account)

function find(Mail, id, accounts) {
  const found = Mail.inbox.messages.whose({ id: id })
  if (found.length === 0 || !allowed(view(found[0]), accounts)) throw new Error('NO_MESSAGE')
  return found[0]
}

const addresses = list => safe(() => list.address(), [])

const plain = text => (text || '').replace(/\s+/g, ' ').trim()
const kept = (draft, body) => plain(safe(() => draft.content(), '')).includes(plain(body))

function saved(draft, inThread) {
  draft.save()
  const out = { subject: draft.subject(), to: addresses(draft.toRecipients), cc: addresses(draft.ccRecipients) }
  if (inThread !== null) out.in_thread = inThread
  return out
}

const ACTIONS = {
  list(Mail, ask) {
    const tests = [{ dateReceived: { _greaterThan: new Date(ask.since) } }]
    if (ask.unread_only) tests.push({ readStatus: false })
    if (ask.query) tests.push({ _or: [{ subject: { _contains: ask.query } }, { sender: { _contains: ask.query } }] })
    const found = Mail.inbox.messages.whose(tests.length > 1 ? { _and: tests } : tests[0])
    const ids = found.id()
    const dates = found.dateReceived()
    const newest = ids
      .map((id, i) => ({ id, at: dates[i] ? dates[i].getTime() : 0 }))
      .filter(entry => !ask.skip.includes(entry.id))
      .sort((a, b) => b.at - a.at)
    const messages = []
    for (const entry of newest) {
      if (messages.length === ask.limit) break
      const message = safe(() => view(Mail.inbox.messages.whose({ id: entry.id })[0]), null)
      if (message && allowed(message, ask.accounts)) messages.push(message)
    }
    return { total: ask.accounts.length ? messages.length : newest.length, messages }
  },

  read(Mail, ask) {
    const m = find(Mail, ask.id, ask.accounts)
    return Object.assign(view(m), {
      to: addresses(m.toRecipients),
      cc: addresses(m.ccRecipients),
      attachments: safe(() => m.mailAttachments.name(), []),
      body: safe(() => m.content(), '') || ''
    })
  },

  draft(Mail, ask) {
    let body = ask.body
    let subject = ask.subject
    let to = ask.to
    let cc = ask.cc
    let original = null

    if (ask.reply_to !== null) {
      original = find(Mail, ask.reply_to, ask.accounts)
      const text = safe(() => original.content(), '') || ''
      const quote = text.trim().slice(0, 5000).split(/\r\n|\r|\n/).map(line => '> ' + line).join('\n')
      if (text.trim()) body += '\n\n' + original.sender() + ', ' + original.dateReceived().toLocaleString() + ':\n' + quote

      const reply = Mail.reply(original, { openingWindow: true, replyToAll: ask.reply_all })
      // At once: a moment later Mail has filled the reply in itself and silently ignores the text.
      reply.content = body
      delay(1)
      if (kept(reply, ask.body)) return saved(reply, true)

      const was = safe(() => original.subject(), '')
      safe(() => reply.close({ saving: 'no' }))
      subject = /^re:/i.test(was) ? was : 'Re: ' + was
      to = [Mail.extractAddressFrom(original.replyTo())]
      cc = ask.reply_all ? addresses(original.ccRecipients) : []
    }

    const draft = Mail.OutgoingMessage({ subject, content: body, visible: true })
    Mail.outgoingMessages.push(draft)
    to.forEach(address => draft.toRecipients.push(Mail.ToRecipient({ address })))
    cc.forEach(address => draft.ccRecipients.push(Mail.CcRecipient({ address })))
    delay(1)
    if (!kept(draft, ask.body)) throw new Error('NO_TEXT')
    return saved(draft, original === null ? null : false)
  }
}
"""

# What osascript says, and what to tell the model. The numbers are Apple event errors, the same in every language.
FAILURES = (
    ("NO_MESSAGE", "There is no message with this id in the inbox. Find it again with action=list."),
    ("NO_TEXT", "Mail lost the text of the draft. Give the text to the user in the chat instead."),
    ("-1743", "macOS does not let Hermes control Mail. Ask the user to allow it: System Settings → Privacy & Security → Automation → Hermes → Mail."),
    ("-1712", "Mail did not answer in time. Try fewer days."),
    ("-600", "The Mail app could not be started."),
)


def ask_mail(action: str, **request: Any) -> Dict[str, Any]:
    command = ["/usr/bin/osascript", "-l", "JavaScript", "-e", SCRIPT, json.dumps({"action": action, **request})]
    try:
        done = subprocess.run(command, stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding="utf-8", timeout=TIMEOUT_SECONDS)
    except subprocess.TimeoutExpired:
        raise MailError(
            "Mail did not answer in time. Either macOS is waiting for the user to allow Hermes to control Mail, or the inbox is large: try fewer days."
        ) from None
    if done.returncode != 0:
        error = done.stderr.strip()
        raise MailError(next((text for mark, text in FAILURES if mark in error), f"Mail refused: {error[-300:]}"))
    return json.loads(done.stdout)
