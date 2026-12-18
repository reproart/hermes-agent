/**
 * Word-level diff for showing a proposed edit: the removed and added text, with the unchanged
 * text between them. Tokens are words and whitespace runs (so a changed line break is visible).
 * Uses Myers' O(ND) algorithm, which is fast when the edit is small, and gives up past a
 * difference budget, in which case the whole text shows as replaced rather than hanging the UI.
 */

export type DiffKind = 'add' | 'del' | 'same'

export interface DiffPart {
  kind: DiffKind
  text: string
}

/** Most edit operations worth computing a fine-grained diff for. */
export const MAX_DIFF_OPS = 2000

const tokenize = (text: string) => text.match(/\s+|\S+/g) ?? []

/** Myers diff over token arrays; null when the edit distance exceeds `maxOps`. */
function myers(a: string[], b: string[], maxOps: number): Array<[DiffKind, string]> | null {
  const n = a.length
  const m = b.length
  const max = Math.min(n + m, maxOps)
  const offset = max + 1
  const trace: Int32Array[] = []
  const v = new Int32Array(2 * max + 3)

  for (let d = 0; d <= max; d++) {
    trace.push(v.slice()) // the furthest-reaching points of round d - 1

    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])
      let x = down ? v[offset + k + 1] : v[offset + k - 1] + 1
      let y = x - k

      while (x < n && y < m && a[x] === b[y]) {
        x++
        y++
      }

      v[offset + k] = x

      if (x >= n && y >= m) {
        const script: Array<[DiffKind, string]> = []
        let cx = n
        let cy = m

        for (let round = d; round > 0; round--) {
          const before = trace[round]
          const ck = cx - cy
          const wasDown = ck === -round || (ck !== round && before[offset + ck - 1] < before[offset + ck + 1])
          const pk = wasDown ? ck + 1 : ck - 1
          const px = before[offset + pk]
          const py = px - pk
          const moveX = wasDown ? px : px + 1
          const moveY = wasDown ? py + 1 : py

          while (cx > moveX && cy > moveY) {
            script.push(['same', a[cx - 1]])
            cx--
            cy--
          }

          if (wasDown) {
            script.push(['add', b[cy - 1]])
            cy--
          } else {
            script.push(['del', a[cx - 1]])
            cx--
          }
        }

        while (cx > 0 && cy > 0) {
          script.push(['same', a[cx - 1]])
          cx--
          cy--
        }

        return script.reverse()
      }
    }
  }

  return null
}

export function diffText(before: string, after: string): DiffPart[] {
  if (before === after) {
    return before ? [{ kind: 'same', text: before }] : []
  }

  const a = tokenize(before)
  const b = tokenize(after)

  // Strip the common head and tail first: most of a note is usually untouched.
  let head = 0

  while (head < a.length && head < b.length && a[head] === b[head]) {
    head++
  }

  let tail = 0

  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) {
    tail++
  }

  const middleA = a.slice(head, a.length - tail)
  const middleB = b.slice(head, b.length - tail)
  const script = myers(middleA, middleB, MAX_DIFF_OPS)

  const ops: Array<[DiffKind, string]> = [
    ...a.slice(0, head).map((t): [DiffKind, string] => ['same', t]),
    ...(script ?? [
      ...middleA.map((t): [DiffKind, string] => ['del', t]),
      ...middleB.map((t): [DiffKind, string] => ['add', t])
    ]),
    ...a.slice(a.length - tail).map((t): [DiffKind, string] => ['same', t])
  ]

  const parts: DiffPart[] = []

  for (const [kind, text] of ops) {
    const last = parts[parts.length - 1]

    if (last && last.kind === kind) {
      last.text += text
    } else {
      parts.push({ kind, text })
    }
  }

  return parts
}

/** The text a diff stands for: `before` (drop adds) or `after` (drop dels). */
export const diffSide = (parts: readonly DiffPart[], side: 'after' | 'before') =>
  parts
    .filter(p => p.kind === 'same' || p.kind === (side === 'before' ? 'del' : 'add'))
    .map(p => p.text)
    .join('')

export type ViewPart = DiffPart | { count: number; kind: 'skip' }

/**
 * For display: long unchanged stretches are cut to their first and last `keep` characters with a
 * `skip` marker between, so a one-word fix in a long note does not show the whole note again.
 */
export function collapseUnchanged(parts: readonly DiffPart[], keep = 240): ViewPart[] {
  return parts.flatMap((part): ViewPart[] => {
    if (part.kind !== 'same' || part.text.length <= keep * 2 + 40) {
      return [part]
    }

    const hasBefore = parts[0] !== part
    const hasAfter = parts[parts.length - 1] !== part
    const out: ViewPart[] = []
    // Cut at word boundaries so a shown fragment never starts or ends mid-word.
    const headEnd = hasBefore ? Math.max(part.text.lastIndexOf(' ', keep), part.text.lastIndexOf('\n', keep), 0) : 0
    const tailRaw = part.text.length - keep

    const tailSpace = Math.min(
      ...[part.text.indexOf(' ', tailRaw), part.text.indexOf('\n', tailRaw)].filter(i => i >= 0),
      part.text.length
    )

    const tailStart = hasAfter ? tailSpace : part.text.length

    if (hasBefore) {
      out.push({ kind: 'same', text: part.text.slice(0, headEnd) })
    }

    out.push({ count: tailStart - headEnd, kind: 'skip' })

    if (hasAfter) {
      out.push({ kind: 'same', text: part.text.slice(tailStart) })
    }

    return out
  })
}
