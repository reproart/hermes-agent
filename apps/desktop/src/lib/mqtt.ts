/** Types and pure helpers for MQTT rules (the API is the mqtt plugin: /api/plugins/mqtt). */

export type MqttAction = 'agent' | 'message' | 'script'

export interface MqttRuleDraft {
  action: MqttAction
  /** Agent only: every tool automations have, not just web search and publishing. */
  all_tools: boolean
  /** Seconds. */
  cooldown: number
  /** `local`, a messenger (`telegram`, `telegram:<chat>`) or a topic (`mqtt:<topic>`). */
  deliver: string
  enabled: boolean
  name: string
  only_changes: boolean
  prompt: string
  script: string
  text: string
  topic: string
}

export interface MqttRuleStatus {
  last_message?: { at: number; payload: string; skipped: null | string; topic: string }
  last_run?: { at: number; detail: string; state: string }
}

export interface MqttRule extends MqttRuleDraft {
  id: string
  status: MqttRuleStatus
}

export interface MqttRules {
  /** What is wrong with hand-written rules in config.yaml. */
  problems: string[]
  publish_topics: string[]
  rules: MqttRule[]
  scripts: string[]
  scripts_dir: string
}

export const NEW_RULE: MqttRuleDraft = {
  action: 'agent',
  all_tools: false,
  cooldown: 0,
  deliver: 'local',
  enabled: true,
  name: '',
  only_changes: false,
  prompt: '',
  script: '',
  text: '',
  topic: ''
}

/** `+` is a whole level, `#` the whole last one. */
export function isTopicFilter(topic: string): boolean {
  const levels = topic.trim().split('/')

  return (
    topic.trim() !== '' &&
    levels.every((level, i) => !/[+#]/.test(level) || level === '+' || (level === '#' && i === levels.length - 1))
  )
}

export const hasWildcard = (topic: string) => /[+#]/.test(topic)

export const ruleReady = (rule: MqttRuleDraft) =>
  isTopicFilter(rule.topic) &&
  { agent: rule.prompt, message: rule.text, script: rule.script }[rule.action].trim() !== '' &&
  !(rule.deliver.startsWith('mqtt:') && (rule.deliver === 'mqtt:' || hasWildcard(rule.deliver)))

/** Topics typed one per line. */
export const parseTopics = (text: string) =>
  text
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
