import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DueChip } from './due-chip'

afterEach(cleanup)

const open = () => fireEvent.click(screen.getByRole('button'))

describe('DueChip', () => {
  it('offers to repeat only where that can be saved', () => {
    render(<DueChip due={null} onPick={vi.fn()} />)
    open()
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it('sets a rule and stops repeating', () => {
    const onRepeat = vi.fn()

    render(<DueChip due="2027-01-01" onPick={vi.fn()} onRepeat={onRepeat} repeat="monthly" />)
    open()

    const select = screen.getByRole<HTMLSelectElement>('combobox')

    expect(select.value).toBe('monthly')
    fireEvent.change(select, { target: { value: 'weekly' } })
    fireEvent.change(select, { target: { value: '' } })
    expect(onRepeat.mock.calls).toEqual([['weekly'], [null]])
  })
})
