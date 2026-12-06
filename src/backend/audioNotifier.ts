import { Capacitor } from '@capacitor/core'
import { LocalNotifications } from '@capacitor/local-notifications'
import { requestLocationPermission } from './locationService'

const ALERT_CHANNEL_ID = 'sports_alerts_critical'
let nativeChannelReady = false
let notificationIdCounter = 100

/**
 * Audio & background-alert notifier for physiological anomalies.
 * Uses Web Audio API + HTMLAudioElement WAV fallback + Vibration API,
 * and delegates to a native Android bridge if attached in the APK.
 */

declare global {
  interface Window {
    AndroidAlertBridge?: {
      triggerBackgroundAlarm?: (title: string, body: string) => void
      stopBackgroundAlarm?: () => void
    }
  }
}

let audioCtx: AudioContext | null = null
let activeAudioEl: HTMLAudioElement | null = null
let customAudioEl: HTMLAudioElement | null = null
let repeatTimer: number | null = null
let criticalTimer: number | null = null

/** Generates a short 880 Hz PCM WAV data URI so HTMLAudioElement can play/loop in background. */
function createBeepWavDataUri(freqHz = 880, durationSec = 0.28): string {
  const sampleRate = 8000
  const numSamples = Math.floor(sampleRate * durationSec)
  const buffer = new ArrayBuffer(44 + numSamples * 2)
  const view = new DataView(buffer)

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i))
  }

  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + numSamples * 2, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeStr(36, 'data')
  view.setUint32(40, numSamples * 2, true)

  for (let i = 0; i < numSamples; i++) {
    const envelope = Math.min(1, i / 160) * Math.min(1, (numSamples - i) / 240)
    const sample = Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * 0.65 * envelope
    view.setInt16(44 + i * 2, Math.floor(sample * 32767), true)
  }

  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return `data:audio/wav;base64,${btoa(binary)}`
}

const ALARM_WAV_URI = createBeepWavDataUri(880, 0.28)

/** Unlocks AudioContext, native Android Notifications, Location, and Motion permissions on user gesture. */
export function unlockAlertAudio(): void {
  try {
    const AudioContextCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (AudioContextCtor && !audioCtx) {
      audioCtx = new AudioContextCtor()
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      void audioCtx.resume()
    }
  } catch {
    // Ignore audio context restrictions
  }

  // Request DeviceMotion/Gyroscope permission if supported by the WebView
  const motionCtor = window.DeviceMotionEvent as unknown as {
    requestPermission?: () => Promise<'granted' | 'denied'>
  }
  if (typeof motionCtor?.requestPermission === 'function') {
    void motionCtor.requestPermission().catch(() => undefined)
  }

  // Request native Android Notification & Location permissions
  if (Capacitor.isNativePlatform()) {
    void LocalNotifications.requestPermissions()
      .then(async (perm) => {
        if (perm.display === 'granted' && !nativeChannelReady) {
          await LocalNotifications.createChannel({
            id: ALERT_CHANNEL_ID,
            name: 'Critical Sports Alerts',
            description: 'Tachycardia and fainting emergency alerts',
            importance: 5,
            visibility: 1,
            vibration: true,
          })
          nativeChannelReady = true
        }
      })
      .catch(() => undefined)
    void requestLocationPermission()
    return
  }

  if ('Notification' in window && Notification.permission === 'default') {
    void Notification.requestPermission().catch(() => undefined)
  }
  void requestLocationPermission()
}

function playSingleToneBurst(): void {
  try {
    if (!activeAudioEl) {
      activeAudioEl = new Audio(ALARM_WAV_URI)
    }
    activeAudioEl.currentTime = 0
    void activeAudioEl.play().catch(() => undefined)
  } catch {
    // Fallback to AudioContext below
  }

  try {
    if (audioCtx && audioCtx.state === 'running') {
      const now = audioCtx.currentTime
      const osc = audioCtx.createOscillator()
      const gain = audioCtx.createGain()
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(880, now)
      osc.frequency.setValueAtTime(1046.5, now + 0.14)
      gain.gain.setValueAtTime(0.001, now)
      gain.gain.exponentialRampToValueAtTime(0.35, now + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3)
      osc.connect(gain)
      gain.connect(audioCtx.destination)
      osc.start(now)
      osc.stop(now + 0.31)
    }
  } catch {
    // Ignore Web Audio errors
  }

  if ('vibrate' in navigator) {
    navigator.vibrate([220, 100, 220])
  }
}

/**
 * Starts repeating audio + vibration + background notification for an active alert.
 */
export function startAlertAlarm(title: string, body: string): void {
  // Native Android Foreground Service / NotificationChannel hook (if present in APK)
  try {
    window.AndroidAlertBridge?.triggerBackgroundAlarm?.(title, body)
  } catch {
    // Ignore bridge errors
  }

  // Register MediaSession metadata so Android WebView keeps audio active when backgrounded
  if ('mediaSession' in navigator) {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title,
        artist: 'Sports Alert Monitor',
        album: body,
      })
      navigator.mediaSession.playbackState = 'playing'
    } catch {
      // Ignore MediaSession errors
    }
  }

  // Show native Android notification on Capacitor APK or Web Notification in browser
  if (Capacitor.isNativePlatform()) {
    notificationIdCounter += 1
    void LocalNotifications.schedule({
      notifications: [
        {
          id: notificationIdCounter,
          title,
          body,
          channelId: ALERT_CHANNEL_ID,
          schedule: { at: new Date(Date.now() + 50) },
        },
      ],
    }).catch(() => undefined)
  } else if ('Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(title, { body, tag: 'sports-alert-active', requireInteraction: true })
    } catch {
      // Ignore notification errors
    }
  }

  playSingleToneBurst()

  if (repeatTimer === null) {
    repeatTimer = window.setInterval(() => {
      playSingleToneBurst()
    }, 2500)
  }
}

function playLoudSirenBurst(): void {
  try {
    if (audioCtx && audioCtx.state === 'running') {
      const now = audioCtx.currentTime
      const osc = audioCtx.createOscillator()
      const gain = audioCtx.createGain()
      osc.type = 'sawtooth'
      osc.frequency.setValueAtTime(1180, now)
      osc.frequency.setValueAtTime(1620, now + 0.18)
      osc.frequency.setValueAtTime(1180, now + 0.36)
      gain.gain.setValueAtTime(0.01, now)
      gain.gain.exponentialRampToValueAtTime(0.95, now + 0.03)
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.55)
      osc.connect(gain)
      gain.connect(audioCtx.destination)
      osc.start(now)
      osc.stop(now + 0.56)
    }
  } catch {
    // Fallback to WAV
  }

  try {
    if (!customAudioEl) {
      customAudioEl = new Audio('/sounds/alarm.mp3')
      customAudioEl.volume = 1.0
    }
    customAudioEl.currentTime = 0
    void customAudioEl.play().catch(() => {
      if (!activeAudioEl) activeAudioEl = new Audio(ALARM_WAV_URI)
      activeAudioEl.volume = 1.0
      activeAudioEl.currentTime = 0
      void activeAudioEl.play().catch(() => undefined)
    })
  } catch {
    // Ignore
  }

  if ('vibrate' in navigator) {
    navigator.vibrate([400, 120, 400, 120, 600])
  }
}

/**
 * Starts a loud, urgent emergency siren for critical unacknowledged fainting/fall alerts.
 * Uses `/sounds/alarm.mp3` if provided in `public/sounds/`, plus synthesized loud siren.
 */
export function startCriticalLoudAlarm(title: string, body: string): void {
  startAlertAlarm(title, body)
  playLoudSirenBurst()

  if (criticalTimer === null) {
    criticalTimer = window.setInterval(() => {
      playLoudSirenBurst()
    }, 1200)
  }
}

/** Stops the repeating alert alarm when the user acknowledges or vitals normalize. */
export function stopAlertAlarm(): void {
  if (repeatTimer !== null) {
    window.clearInterval(repeatTimer)
    repeatTimer = null
  }
  if (criticalTimer !== null) {
    window.clearInterval(criticalTimer)
    criticalTimer = null
  }
  if (activeAudioEl) {
    activeAudioEl.pause()
    activeAudioEl.currentTime = 0
  }
  if (customAudioEl) {
    customAudioEl.pause()
    customAudioEl.currentTime = 0
  }
  if ('mediaSession' in navigator) {
    try {
      navigator.mediaSession.playbackState = 'none'
    } catch {
      // Ignore
    }
  }
  try {
    window.AndroidAlertBridge?.stopBackgroundAlarm?.()
  } catch {
    // Ignore
  }
}
