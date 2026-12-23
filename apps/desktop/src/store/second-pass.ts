import { atom } from 'nanostores'

/** The next message is answered with a second pass: a fresh run checks the answer first (agent/second_pass.py). */
export const $secondPass = atom(false)

/** For the message being sent: whether it was switched on. It goes off by itself. */
export function takeSecondPass(): boolean {
  const on = $secondPass.get()

  if (on) {
    $secondPass.set(false)
  }

  return on
}
