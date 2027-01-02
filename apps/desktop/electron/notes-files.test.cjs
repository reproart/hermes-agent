const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

const {
  createNoteForIpc,
  extractTags,
  isNoteName,
  listNotesForIpc,
  openNoteForIpc,
  readLearnForIpc,
  readNoteTextForIpc,
  revealNoteForIpc,
  writeLearnForIpc,
  writeNoteTextForIpc
} = require('./notes-files.cjs')

function notesDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-notes-test-'))
  const write = (name, body = 'x', mtime) => {
    const p = path.join(dir, name)
    fs.writeFileSync(p, body)
    if (mtime) fs.utimesSync(p, mtime, mtime)
    return p
  }

  return { dir, write, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) }
}

test('isNoteName accepts text/markdown notes only, never dotfiles', () => {
  for (const ok of ['a.md', '#ai думанье.txt', 'B.MARKDOWN', 'c.mdx', 'd.text']) assert.equal(isNoteName(ok), true, ok)
  for (const bad of ['a.backup', '.hidden.md', 'a.txt.backup', 'script.sh', 'app.app', 'noext', 'a.pdf']) {
    assert.equal(isNoteName(bad), false, bad)
  }
})

test('listNotes returns regular note files newest first, ignoring everything else', async () => {
  const t = notesDir()

  try {
    t.write('old.md', 'a', new Date('2020-01-01'))
    t.write('new.txt', 'bb', new Date('2026-01-01'))
    t.write('#ai.txt.backup')
    t.write('.hidden.md')
    t.write('image.png')
    fs.mkdirSync(path.join(t.dir, 'sub.md')) // a directory named like a note

    const { notes, truncated, error } = await listNotesForIpc(t.dir)

    assert.equal(error, undefined)
    assert.equal(truncated, false)
    assert.deepEqual(notes.map(n => n.name), ['new.txt', 'old.md'])
    assert.equal(notes[0].size, 2)
    assert.equal(notes[0].path, path.join(fs.realpathSync(t.dir), 'new.txt'))
    assert.equal(notes[0].folder, '')
  } finally {
    t.cleanup()
  }
})

test('listNotes walks subfolders, reports each note\'s folder, and skips what it must not enter', async () => {
  const t = notesDir()

  try {
    const mk = (rel, mtime) => {
      const p = path.join(t.dir, rel)
      fs.mkdirSync(path.dirname(p), { recursive: true })
      fs.writeFileSync(p, 'x')
      fs.utimesSync(p, mtime, mtime)
    }

    mk('root.md', new Date('2026-01-01'))
    mk('Projects/plan.md', new Date('2026-03-01'))
    mk('Projects/2026/deep.txt', new Date('2026-02-01'))
    mk('.hidden/secret.md', new Date('2026-04-01'))
    mk('node_modules/pkg/readme.md', new Date('2026-04-01'))
    // A symlink back to the root must not be followed (no loops, no duplicates).
    fs.symlinkSync(t.dir, path.join(t.dir, 'loop'))

    const { notes, truncated } = await listNotesForIpc(t.dir)

    assert.equal(truncated, false)
    assert.deepEqual(
      notes.map(n => [n.folder, n.name]),
      [['Projects', 'plan.md'], ['Projects/2026', 'deep.txt'], ['', 'root.md']]
    )
  } finally {
    t.cleanup()
  }
})

test('listNotes bounds the walk by depth and by files scanned, and says so', async () => {
  const t = notesDir()

  try {
    for (const rel of ['a.md', 'one/b.md', 'one/two/c.md', 'one/two/three/d.md']) {
      const p = path.join(t.dir, rel)
      fs.mkdirSync(path.dirname(p), { recursive: true })
      fs.writeFileSync(p, 'x')
    }

    const shallow = await listNotesForIpc(t.dir, { maxDepth: 1 })

    assert.deepEqual(shallow.notes.map(n => n.name).sort(), ['a.md', 'b.md'])

    const capped = await listNotesForIpc(t.dir, { scanLimit: 2 })

    assert.equal(capped.notes.length, 2)
    assert.equal(capped.truncated, true)
  } finally {
    t.cleanup()
  }
})

test('listNotes caps the list and says so; a missing folder is an error, not a throw', async () => {
  const t = notesDir()

  try {
    for (let i = 0; i < 5; i++) t.write(`n${i}.md`)

    const capped = await listNotesForIpc(t.dir, { limit: 3 })

    assert.equal(capped.notes.length, 3)
    assert.equal(capped.truncated, true)

    const missing = await listNotesForIpc(path.join(t.dir, 'nope'))

    assert.deepEqual(missing.notes, [])
    assert.ok(missing.error)
  } finally {
    t.cleanup()
  }
})

test('open: iA Writer first, default app as the fallback, and only for note files', async () => {
  const t = notesDir()

  try {
    const note = t.write('a.md')
    const exe = t.write('run.sh')
    const calls = []
    const shell = { openPath: async p => (calls.push(['openPath', p]), ''), showItemInFolder: p => calls.push(['reveal', p]) }
    const ok = (_cmd, _args, cb) => cb(null)
    const fail = (_cmd, _args, cb) => cb(new Error('no such app'))

    const viaApp = await openNoteForIpc(note, { app: 'ia-writer', execFile: ok, platform: 'darwin', shell })
    assert.deepEqual(viaApp, { ok: true, app: 'ia-writer' })
    assert.equal(calls.length, 0, 'default app not used when iA Writer opened it')

    const fellBack = await openNoteForIpc(note, { app: 'ia-writer', execFile: fail, platform: 'darwin', shell })
    assert.deepEqual(fellBack, { ok: true, app: 'default' })
    assert.equal(calls[0][0], 'openPath')

    // Explicit app is macOS-only; elsewhere it is simply the default app.
    assert.deepEqual(await openNoteForIpc(note, { app: 'ia-writer', execFile: ok, platform: 'win32', shell }), {
      ok: true,
      app: 'default'
    })

    // Never launches non-note files.
    await assert.rejects(openNoteForIpc(exe, { shell }), /Only note files/)
    await assert.rejects(revealNoteForIpc(exe, { shell }), /Only note files/)

    await revealNoteForIpc(note, { shell })
    assert.equal(calls.at(-1)[0], 'reveal')
  } finally {
    t.cleanup()
  }
})

test('open reports the OS error instead of claiming success', async () => {
  const t = notesDir()

  try {
    const note = t.write('a.txt')
    const shell = { openPath: async () => 'No application knows how to open it' }

    assert.deepEqual(await openNoteForIpc(note, { shell }), { ok: false, error: 'No application knows how to open it' })
  } finally {
    t.cleanup()
  }
})

test('extractTags finds #tags in text, not headings, code, URLs or numbers', () => {
  const text = [
    '# Heading',
    'claw esp32 #AI #embs',
    'See (#Идея) and https://example.com/#anchor, C# and a#b.',
    'issue #123 and #2026 are numbers; #v2 is a tag; #deep/nested- ok.',
    'inline `#notatag` code',
    '```',
    '#fenced',
    '```',
    '~~~',
    '#tilde',
    '~~~',
    '#ai again'
  ].join('\n')

  assert.deepEqual(extractTags(text), ['ai', 'embs', 'идея', 'v2', 'deep/nested'])
  // the tag in the name of a linked note is that note's own
  assert.deepEqual(extractTags('see [[Политика #personal]] and [[план|наш #plan]] #work'), ['work'])
})

test('listNotes attaches tags, and re-reads a note only after it changed', async () => {
  const t = notesDir()

  try {
    const p = t.write('a.txt', 'first #one', new Date('2026-01-01'))

    t.write('big.md', `#huge ${'x'.repeat(600 * 1024)}`, new Date('2025-01-01'))

    let first = await listNotesForIpc(t.dir)

    assert.deepEqual(first.notes.find(n => n.name === 'a.txt').tags, ['one'])
    assert.deepEqual(first.notes.find(n => n.name === 'big.md').tags, []) // too big to scan

    fs.writeFileSync(p, 'now #two #three')
    fs.utimesSync(p, new Date('2026-02-01'), new Date('2026-02-01'))

    first = await listNotesForIpc(t.dir)

    assert.deepEqual(first.notes.find(n => n.name === 'a.txt').tags, ['two', 'three'])
  } finally {
    t.cleanup()
  }
})

test('readNoteText returns the full text with LF endings and remembers CRLF', async () => {
  const t = notesDir()

  try {
    const lf = t.write('a.md', 'one\ntwo\n')
    const crlf = t.write('b.txt', 'one\r\ntwo\r\n')

    assert.deepEqual(
      { ...(await readNoteTextForIpc(lf)), mtimeMs: 0 },
      { authors: [[], [], []], text: 'one\ntwo\n', eol: 'lf', mtimeMs: 0, size: 8 }
    )
    assert.equal((await readNoteTextForIpc(crlf)).text, 'one\ntwo\n')
    assert.equal((await readNoteTextForIpc(crlf)).eol, 'crlf')
    await assert.rejects(readNoteTextForIpc(t.write('c.png', 'x')), /note files/)
  } finally {
    t.cleanup()
  }
})

test('who wrote what stays out of the text, survives an edit and shows in the list', async () => {
  const t = notesDir()

  try {
    const made = await createNoteForIpc(t.dir, 'answer', 'From the model #ai', { author: '&deepseek-flash' })
    const read = await readNoteTextForIpc(made.path)

    assert.deepEqual([read.text, read.authors], ['From the model #ai\n', [['&deepseek-flash'], []]])

    await writeNoteTextForIpc(made.path, `${read.text}Mine\nFixed\n`, read.mtimeMs, 'lf', {
      steps: [{ text: `${read.text}Mine\n`, who: null }, { text: `${read.text}Mine\nFixed\n`, who: '&m' }]
    })
    const after = await readNoteTextForIpc(made.path)

    assert.deepEqual(after.authors, [['&deepseek-flash'], [], ['&m'], []])

    const { notes } = await listNotesForIpc(t.dir)

    assert.deepEqual([notes[0].authors, notes[0].tags], [['&deepseek-flash', '&m'], ['ai']])
  } finally {
    t.cleanup()
  }
})

test('writeNoteText saves, keeps CRLF, and refuses to overwrite a file that changed on disk', async () => {
  const t = notesDir()

  try {
    const file = t.write('a.md', 'old\r\n')
    const loaded = await readNoteTextForIpc(file)

    const saved = await writeNoteTextForIpc(file, 'new line\nsecond\n', loaded.mtimeMs, loaded.eol)
    assert.equal(saved.ok, true)
    assert.equal(fs.readFileSync(file, 'utf8'), 'new line\r\nsecond\r\n')

    // someone else edits the file after we saved
    fs.writeFileSync(file, 'edited elsewhere')
    fs.utimesSync(file, new Date('2031-01-01'), new Date('2031-01-01'))

    const conflict = await writeNoteTextForIpc(file, 'mine', saved.mtimeMs, 'lf')
    assert.equal(conflict.ok, false)
    assert.equal(conflict.conflict, true)
    assert.equal(fs.readFileSync(file, 'utf8'), 'edited elsewhere')

    await assert.rejects(writeNoteTextForIpc(t.write('x.sh', 'x'), 'x', 0, 'lf'), /note files/)
    await assert.rejects(writeNoteTextForIpc(file, 42, 0, 'lf'), /string/)
  } finally {
    t.cleanup()
  }
})

test('createNote writes <stem>.md, never overwrites, and numbers a taken name', async () => {
  const t = notesDir()

  try {
    const first = await createNoteForIpc(t.dir, 'my-answer', '# Title\nbody')

    assert.equal(first.name, 'my-answer.md')
    assert.equal(fs.readFileSync(first.path, 'utf8'), '# Title\nbody\n')

    const second = await createNoteForIpc(t.dir, 'my-answer', 'other text')
    const third = await createNoteForIpc(t.dir, 'my-answer', 'third')

    assert.deepEqual([second.name, third.name], ['my-answer 2.md', 'my-answer 3.md'])
    assert.equal(fs.readFileSync(first.path, 'utf8'), '# Title\nbody\n') // untouched
    assert.equal(path.dirname(first.path), fs.realpathSync(t.dir))
  } finally {
    t.cleanup()
  }
})

test('createNote cleans the stem and refuses empty text, a missing folder and a huge note', async () => {
  const t = notesDir()

  try {
    const evil = await createNoteForIpc(t.dir, '../../etc/pass:wd?', 'x')

    assert.equal(path.dirname(evil.path), fs.realpathSync(t.dir))
    assert.ok(!evil.name.includes('/') && !evil.name.includes('..'))
    assert.equal((await createNoteForIpc(t.dir, '...', 'x')).name, 'note.md')
    assert.equal((await createNoteForIpc(t.dir, 'a'.repeat(300), 'x')).name.length, 80 + '.md'.length)

    await assert.rejects(createNoteForIpc(t.dir, 'a', '   '), /no text/)
    await assert.rejects(createNoteForIpc(path.join(t.dir, 'missing'), 'a', 'x'))
    await assert.rejects(createNoteForIpc(t.dir, 'a', 'x'.repeat(3 * 1024 * 1024)), /too large/)
  } finally {
    t.cleanup()
  }
})

test('learn questions live beside the note in .learn/<name>.json, cleaned, and go away when emptied', async () => {
  const t = notesDir()

  try {
    const note = t.write('Страховка квартиры.md', '# Страховка\n\nдо 15 марта\n')

    assert.deepEqual(await readLearnForIpc(note), { questions: [] })

    const saved = await writeLearnForIpc(
      note,
      [
        { question: ' Когда продлевать страховку? ', key: 'до 15 марта', style: 'implicit' },
        { question: 'Что я записал про страховку?', key: '15 марта', style: 'odd' }
      ],
      { now: () => new Date('2026-12-27T10:00:00Z') }
    )
    assert.deepEqual(saved, { ok: true, count: 2 })

    const file = path.join(t.dir, '.learn', 'Страховка квартиры.md.json')
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))
    assert.equal(data.note, 'Страховка квартиры.md')
    assert.equal(data.approved, '2026-12-27')
    assert.deepEqual(data.questions[0], { question: 'Когда продлевать страховку?', key: 'до 15 марта', style: 'implicit' })
    assert.equal(data.questions[1].style, 'implicit')
    assert.deepEqual(fs.readdirSync(path.join(t.dir, '.learn')), ['Страховка квартиры.md.json'])

    const read = await readLearnForIpc(note)
    assert.equal(read.questions.length, 2)
    assert.equal(read.approved, '2026-12-27')

    // the notes list never shows the hidden folder
    const listed = await listNotesForIpc(t.dir)
    assert.deepEqual(listed.notes.map(n => n.name), ['Страховка квартиры.md'])

    assert.deepEqual(await writeLearnForIpc(note, []), { ok: true, count: 0 })
    assert.equal(fs.existsSync(file), false)
  } finally {
    t.cleanup()
  }
})

test('learn questions are refused for a file that is not a note, or when malformed', async () => {
  const t = notesDir()

  try {
    const note = t.write('a.md', 'x')
    const script = t.write('run.sh', 'echo')

    await assert.rejects(writeLearnForIpc(script, [{ question: 'q', key: 'k' }]), /note files/)
    await assert.rejects(writeLearnForIpc(note, 'nope'), /list/)
    await assert.rejects(writeLearnForIpc(note, [{ question: '', key: 'k' }]), /question and a key/)
    await assert.rejects(writeLearnForIpc(note, Array.from({ length: 51 }, () => ({ question: 'q', key: 'k' }))), /At most 50/)
  } finally {
    t.cleanup()
  }
})
