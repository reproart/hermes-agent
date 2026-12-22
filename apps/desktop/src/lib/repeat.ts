/** How a card can repeat; the board computes the dates (hermes_cli/kanban_repeat.py). */
export const REPEAT_RULES = ['daily', 'weekdays', 'weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'] as const

export type RepeatRule = (typeof REPEAT_RULES)[number]
