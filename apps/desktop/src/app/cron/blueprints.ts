import type { CronBlueprint, CronBlueprintField } from '@/types/hermes'

/** Results stay in the app unless the user picks a messenger. */
const LOCAL = 'local'

/** The fields to ask for. 'origin' means the chat a job was set up from, and there is none here; a lone choice is no question. */
export function blueprintFields(blueprint: CronBlueprint): CronBlueprintField[] {
  return blueprint.fields
    .map(field =>
      field.name === 'deliver' ? { ...field, options: field.options.filter(option => option !== 'origin') } : field
    )
    .filter(field => field.name !== 'deliver' || field.options.length > 1)
}

/** Defaults of every field; free text starts out in the user's language, choices keep the engine's own values. */
export const initialBlueprintValues = (
  blueprint: CronBlueprint,
  term: (text: string) => string
): Record<string, string> =>
  Object.fromEntries(
    blueprint.fields.map(({ default: value, name, type }) => [
      name,
      name === 'deliver' ? LOCAL : type === 'text' ? term(value ?? '') : (value ?? '')
    ])
  )
