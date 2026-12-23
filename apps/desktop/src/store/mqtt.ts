import { atom } from 'nanostores'

import type { MqttRuleDraft, MqttRules } from '@/lib/mqtt'

const BASE = '/api/plugins/mqtt'

export interface MqttState {
  data: MqttRules | null
  /** Why the last refresh failed; the list on screen stays. */
  error: null | string
}

export const $mqtt = atom<MqttState>({ data: null, error: null })

const api = <T>(path: string, method = 'GET', body?: unknown) =>
  window.hermesDesktop.api<T>({ body, method, path: `${BASE}${path}` })

const rulePath = (id: string) => `/rules/${encodeURIComponent(id)}`

let latest = 0

export async function refreshMqtt() {
  const call = ++latest

  try {
    const data = await api<MqttRules>('/rules')

    if (call === latest) {
      $mqtt.set({ data, error: null })
    }
  } catch (err) {
    if (call === latest) {
      $mqtt.set({ ...$mqtt.get(), error: err instanceof Error ? err.message : String(err) })
    }
  }
}

/** These throw: the caller keeps its form open and shows the reason. */
async function change(path: string, method: string, body?: unknown) {
  await api(path, method, body)
  await refreshMqtt()
}

export const saveMqttRule = (id: null | string, rule: Partial<MqttRuleDraft>) =>
  id ? change(rulePath(id), 'PUT', rule) : change('/rules', 'POST', rule)

export const deleteMqttRule = (id: string) => change(rulePath(id), 'DELETE')

export const savePublishTopics = (topics: string[]) => change('/publish-topics', 'PUT', { topics })

/** The gateway treats the message as if it had just arrived; the result appears in the rule's status. */
export const runMqttRule = (id: string, topic: string, payload: string) =>
  change(`${rulePath(id)}/run`, 'POST', { payload, topic })
