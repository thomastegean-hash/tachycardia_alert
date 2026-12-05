import type { AlertRecord } from '../db/alertsDb'

export interface TelegramContact {
  id: string
  name: string
  chatId: string
  enabled: boolean
}

export interface TelegramConfig {
  enabled: boolean
  botToken: string
  contacts: TelegramContact[]
}

const TELEGRAM_STORAGE_KEY = 'sports_telegram_config_v1'

const DEFAULT_CONFIG: TelegramConfig = {
  enabled: false,
  botToken: import.meta.env.VITE_TELEGRAM_BOT_TOKEN ?? '',
  contacts: [],
}

/** Loads Telegram bot token and emergency contacts from local storage. */
export function loadTelegramConfig(): TelegramConfig {
  try {
    const raw = window.localStorage.getItem(TELEGRAM_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_CONFIG }
    const parsed = JSON.parse(raw) as Partial<TelegramConfig>
    return {
      enabled: Boolean(parsed.enabled),
      botToken:
        typeof parsed.botToken === 'string' && parsed.botToken.length > 0
          ? parsed.botToken
          : DEFAULT_CONFIG.botToken,
      contacts: Array.isArray(parsed.contacts) ? parsed.contacts : [],
    }
  } catch {
    return { ...DEFAULT_CONFIG }
  }
}

/** Persists Telegram bot token and contact selection to local storage. */
export function saveTelegramConfig(config: TelegramConfig): void {
  try {
    window.localStorage.setItem(TELEGRAM_STORAGE_KEY, JSON.stringify(config))
  } catch {
    // Ignore storage quota errors
  }
}

async function postMessage(
  botToken: string,
  chatId: string,
  text: string,
): Promise<{ ok: boolean; error?: string }> {
  const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId.trim(),
      text,
    }),
  })

  if (!response.ok) {
    const body = await response.text()
    return { ok: false, error: `HTTP ${response.status}: ${body}` }
  }
  return { ok: true }
}

/**
 * Sends an alert message to all enabled Telegram contacts.
 */
export async function sendTelegramAlert(
  record: AlertRecord,
  configOverride?: TelegramConfig,
): Promise<{ sent: number; failed: number; errors: string[] }> {
  const config = configOverride ?? loadTelegramConfig()
  const token = config.botToken.trim()
  const targets = config.contacts.filter((c) => c.enabled && c.chatId.trim().length > 0)

  if (!config.enabled || !token || targets.length === 0) {
    return { sent: 0, failed: 0, errors: [] }
  }

  const text = [
    `🚨 SPORTS ALERT: ${record.title}`,
    `Severity: ${record.badge}`,
    `HR: ${record.hr} BPM | SpO₂: ${record.spo2}%`,
    `Details: ${record.detail}`,
    `Time: ${record.time}`,
  ].join('\n')

  return sendToTargets(token, targets, text)
}

/**
 * Sends a test message to all enabled contacts to verify bot token & chat IDs.
 */
export async function sendTestTelegramMessage(
  configOverride?: TelegramConfig,
): Promise<{ sent: number; failed: number; errors: string[] }> {
  const config = configOverride ?? loadTelegramConfig()
  const token = config.botToken.trim()
  const targets = config.contacts.filter((c) => c.enabled && c.chatId.trim().length > 0)

  if (!token) {
    return { sent: 0, failed: 0, errors: ['Missing Telegram Bot Token.'] }
  }
  if (targets.length === 0) {
    return { sent: 0, failed: 0, errors: ['Select at least one enabled contact.'] }
  }

  const text = '✅ Sports Alert Monitor: Test notification connected successfully.'
  return sendToTargets(token, targets, text)
}

async function sendToTargets(
  token: string,
  targets: TelegramContact[],
  text: string,
): Promise<{ sent: number; failed: number; errors: string[] }> {
  let sent = 0
  let failed = 0
  const errors: string[] = []

  await Promise.all(
    targets.map(async (contact) => {
      try {
        const res = await postMessage(token, contact.chatId, text)
        if (res.ok) {
          sent += 1
        } else {
          failed += 1
          errors.push(`${contact.name || contact.chatId}: ${res.error}`)
        }
      } catch (err) {
        failed += 1
        errors.push(`${contact.name || contact.chatId}: ${String(err)}`)
      }
    }),
  )

  return { sent, failed, errors }
}
