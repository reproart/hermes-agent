const assert = require('node:assert/strict')
const test = require('node:test')

const cases = require('../../../tests/plugins/note_authorship/cases.json')
const { characters, edited, join, othersByLine, rewrite, safeAuthor, split } = require('./note-authorship.cjs')

function mark(text, parts) {
  const authors = new Array(characters(text).length).fill(null)

  for (const [who, part] of parts) {
    const start = characters(text.slice(0, text.indexOf(part))).length

    authors.fill(who, start, start + characters(part).length)
  }

  return authors
}

for (const { about, authors, expect, new: next, old, who } of cases) {
  test(`an edit gives its author only what is new: ${about}`, () => {
    const after = rewrite(old, mark(old, authors), next, who)

    if (expect === 'none') assert.ok(!characters(next).some((char, i) => char.trim() && after[i]))
    else
      assert.deepEqual(
        after,
        mark(
          next,
          expect.filter(([, part], i) => expect.findIndex(e => e[1] === part) === i)
        )
      )

    const note = split(join(next, after))
    assert.deepEqual([note.text, note.authors], [next, after])
  })
}

test('versions in one save: the user, then the model, then the user again', () => {
  const file = edited('one\n', [
    { text: 'one\ntwo\n', who: null },
    { text: 'one\ntwo three\n', who: '&m' },
    { text: 'one\ntwo three\nfour\n', who: null }
  ])

  const { authors, text } = split(file)
  assert.deepEqual(othersByLine(text, authors), [[], ['&m'], [], []])
  assert.equal(edited(file, [{ text: 'one\n', who: null }]), 'one\n')
})

test('a block that belongs to an older text is kept for the backend to put right', () => {
  const signed = join('mine\nhis\n', mark('mine\nhis\n', [['&m', 'his']])).replace('mine', 'changed')
  assert.equal(split(signed).authors, null)
  assert.match(edited(signed, [{ text: 'new\n', who: null }]), /^new\n\n---\nAnnotations: .*\n&m: 5,3 {2}\n\.\.\.\n$/)
})

test('names are made safe', () => {
  assert.equal(safeAuthor('&qwen:7b\n<x>'), '&qwen\\:7b \\<x\\>')
  assert.equal(safeAuthor('&  '), null)
  assert.equal(safeAuthor('evil'), null)
  assert.equal(safeAuthor(null), null)
})
