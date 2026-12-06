import {
  createElement,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type ReactNode,
} from 'react'
import {
  TachycardiaBackend,
  type TachycardiaEvaluation,
} from './backend/tachycardiaBackend'
import {
  computeAgeMaxHr,
  computeSupramaxCeiling,
  type BiologicalSex,
} from './backend/tachycardiaFormulas'
import {
  clearAlerts,
  getAlerts,
  initAlertsDb,
  insertAlert,
  type AlertRecord,
} from './db/alertsDb'
import {
  sendTelegramAlert,
  loadTelegramConfig,
  saveTelegramConfig,
  sendTestTelegramMessage,
  type TelegramConfig,
} from './backend/telegramNotifier'
import {
  startAlertAlarm,
  startCriticalLoudAlarm,
  stopAlertAlarm,
  unlockAlertAudio,
} from './backend/audioNotifier'
import { FallDetector, type ImuSample } from './backend/fallDetector'
import { DemoStreamer } from './backend/demoStreamer'
import { getCurrentLocationSnapshot } from './backend/locationService'

type DataSourceMode = 'websocket' | 'ble'
const DEV_CONFIG_KEY = 'sports_dev_config_v1'

function loadDevConfig(): {
  dataSource: DataSourceMode
  wsUrl: string
  supramaxPct: number
  fallSensitivity: number
} {
  try {
    const raw = window.localStorage.getItem(DEV_CONFIG_KEY)
    if (!raw) {
      return {
        dataSource: 'websocket',
        wsUrl: 'ws://localhost:8000/ws/telemetry',
        supramaxPct: 15,
        fallSensitivity: 5,
      }
    }
    const parsed = JSON.parse(raw) as {
      dataSource?: DataSourceMode
      wsUrl?: string
      supramaxPct?: number
      fallSensitivity?: number
    }
    return {
      dataSource: parsed.dataSource === 'ble' ? 'ble' : 'websocket',
      wsUrl: parsed.wsUrl || 'ws://localhost:8000/ws/telemetry',
      supramaxPct:
        typeof parsed.supramaxPct === 'number'
          ? Math.max(0, Math.min(30, Math.round(parsed.supramaxPct)))
          : 15,
      fallSensitivity:
        typeof parsed.fallSensitivity === 'number'
          ? Math.max(1, Math.min(10, Math.round(parsed.fallSensitivity)))
          : 5,
    }
  } catch {
    return {
      dataSource: 'websocket',
      wsUrl: 'ws://localhost:8000/ws/telemetry',
      supramaxPct: 15,
      fallSensitivity: 5,
    }
  }
}

export interface IncomingTelemetry {
  hrObs: number
  spm?: number
  sqiHr?: number
  iMet?: number
  spo2?: number
  pi?: number
  brpm?: number
  dt?: number
}

declare global {
  interface Window {
    pushTelemetry?: (sample: IncomingTelemetry) => void
    pushImuSample?: (sample: ImuSample) => void
  }
}

type NavTab = 'Live' | 'Alerts' | 'History' | 'Profile'
type HistoryFilter = 'all' | 'hr' | 'spo2'

const phases = [
  { name: 'INHALE', duration: 4 },
  { name: 'HOLD', duration: 2 },
  { name: 'EXHALE', duration: 6 },
] as const

function Icon({
  name,
  size = 16,
}: {
  name: 'alert' | 'heart' | 'oxygen' | 'play' | 'pause' | 'live' | 'history' | 'profile'
  size?: number
}) {
  const shared = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  }

  switch (name) {
    case 'alert':
      return (
        <svg {...shared}>
          <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
          <line x1="12" y1="9" x2="12" y2="13" />
          <line x1="12" y1="17" x2="12.01" y2="17" />
        </svg>
      )
    case 'heart':
      return (
        <svg {...shared}>
          <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
          <path d="M3.22 12H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27" />
        </svg>
      )
    case 'oxygen':
      return (
        <svg {...shared}>
          <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" />
        </svg>
      )
    case 'play':
      return (
        <svg {...shared}>
          <polygon points="6 4 20 12 6 20 6 4" />
        </svg>
      )
    case 'pause':
      return (
        <svg {...shared}>
          <rect x="6" y="4" width="4" height="16" rx="1" />
          <rect x="14" y="4" width="4" height="16" rx="1" />
        </svg>
      )
    case 'live':
      return (
        <svg {...shared}>
          <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
        </svg>
      )
    case 'history':
      return (
        <svg {...shared}>
          <circle cx="12" cy="12" r="9" />
          <polyline points="12 7 12 12 15 15" />
        </svg>
      )
    case 'profile':
      return (
        <svg {...shared}>
          <circle cx="12" cy="8" r="4" />
          <path d="M20 21a8 8 0 0 0-16 0" />
        </svg>
      )
  }
}

function Button({
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return createElement('button', { type, ...props })
}

function Heading({
  level,
  children,
  ...props
}: HTMLAttributes<HTMLHeadingElement> & {
  level: 1 | 2 | 3
  children: ReactNode
}) {
  return createElement(`h${level}`, props, children)
}

function Metric({
  icon,
  label,
  value,
  unit,
  baseline,
  active,
}: {
  icon: 'heart' | 'oxygen'
  label: string
  value: string
  unit: string
  baseline: string
  active: boolean
}) {
  return (
    <div className={`metric ${active ? 'is-active' : ''}`}>
      <div className="metric-header">
        <Icon name={icon} size={16} />
        <span className="metric-label">{label}</span>
      </div>
      <div className={`metric-value ${active ? 'is-active' : ''}`}>
        {value}
        <span>{unit}</span>
      </div>
      <span className="metric-baseline">{baseline}</span>
    </div>
  )
}

const PROFILE_STORAGE_KEY = 'sports_profile_v1'

function loadSavedProfile(): { age: number; sex: BiologicalSex } {
  try {
    const raw = window.localStorage.getItem(PROFILE_STORAGE_KEY)
    if (!raw) return { age: 30, sex: 'male' }
    const parsed = JSON.parse(raw) as { age?: number; sex?: BiologicalSex }
    return {
      age: typeof parsed.age === 'number' ? Math.max(10, Math.min(100, parsed.age)) : 30,
      sex: parsed.sex === 'female' ? 'female' : 'male',
    }
  } catch {
    return { age: 30, sex: 'male' }
  }
}

export default function App() {
  const savedProfile = loadSavedProfile()
  const [activeTab, setActiveTab] = useState<NavTab>('Live')
  const [running, setRunning] = useState(false)
  const [phaseIndex, setPhaseIndex] = useState(0)
  const [seconds, setSeconds] = useState<number>(phases[0].duration)
  const [dismissed, setDismissed] = useState(false)

  const [age, setAge] = useState<number>(savedProfile.age)
  const [sex, setSex] = useState<BiologicalSex>(savedProfile.sex)

  const [hrSeries, setHrSeries] = useState<number[]>([])
  const [liveSpo2, setLiveSpo2] = useState<number | null>(null)
  const [liveBrpm, setLiveBrpm] = useState<number | null>(null)
  const [evaluation, setEvaluation] = useState<TachycardiaEvaluation | null>(null)
  const [lastPacketAt, setLastPacketAt] = useState<number | null>(null)

  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all')
  const [history, setHistory] = useState<AlertRecord[]>([])
  const [dbEngine, setDbEngine] = useState<'sqlite' | 'web-fallback'>('web-fallback')

  const [tgConfig, setTgConfig] = useState<TelegramConfig>(() => loadTelegramConfig())
  const [newContactName, setNewContactName] = useState('')
  const [newContactChatId, setNewContactChatId] = useState('')
  const [tgStatus, setTgStatus] = useState<string | null>(null)

  const initialDev = loadDevConfig()
  const [devMenuOpen, setDevMenuOpen] = useState(false)
  const [dataSource, setDataSource] = useState<DataSourceMode>(initialDev.dataSource)
  const [wsUrl, setWsUrl] = useState(initialDev.wsUrl)
  const [supramaxPct, setSupramaxPct] = useState<number>(initialDev.supramaxPct)
  const [fallSensitivity, setFallSensitivity] = useState<number>(initialDev.fallSensitivity)
  const [faintingAlertActive, setFaintingAlertActive] = useState(false)
  const [faintingCountdown, setFaintingCountdown] = useState<number | null>(null)
  const [faintingNotified, setFaintingNotified] = useState(false)
  const [wsConnected, setWsConnected] = useState(false)
  const [demoRunning, setDemoRunning] = useState(false)
  const [demoCountdown, setDemoCountdown] = useState<number | null>(null)
  const [sourceStatus, setSourceStatus] = useState<string>('Idle')

  const backendRef = useRef<TachycardiaBackend>(new TachycardiaBackend())
  const fallDetectorRef = useRef<FallDetector>(new FallDetector())
  const demoStreamerRef = useRef<DemoStreamer>(new DemoStreamer())
  const wasAlertActiveRef = useRef(false)
  const lastTachycardiaAtRef = useRef<number>(0)
  const faintingDeadlineRef = useRef<number | null>(null)
  const latestVitalsRef = useRef<{ hr: number | null; spo2: number | null }>({
    hr: null,
    spo2: null,
  })
  const wsRef = useRef<WebSocket | null>(null)
  const profileTapCountRef = useRef(0)
  const profileTapTimerRef = useRef<number | null>(null)

  useEffect(() => {
    saveTelegramConfig(tgConfig)
  }, [tgConfig])

  useEffect(() => {
    backendRef.current.setSupramaxPct(supramaxPct)
    fallDetectorRef.current.setSensitivity(fallSensitivity)
    try {
      window.localStorage.setItem(
        DEV_CONFIG_KEY,
        JSON.stringify({ dataSource, wsUrl, supramaxPct, fallSensitivity }),
      )
    } catch {
      // Ignore storage quota errors
    }
  }, [dataSource, wsUrl, supramaxPct, fallSensitivity])

  useEffect(() => {
    unlockAlertAudio()
    const unlockOnce = () => unlockAlertAudio()
    window.addEventListener('pointerdown', unlockOnce, { once: true })
    return () => window.removeEventListener('pointerdown', unlockOnce)
  }, [])

  useEffect(() => {
    backendRef.current.setProfile({ age, sex })
    try {
      window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify({ age, sex }))
    } catch {
      // Ignore storage quota errors
    }
  }, [age, sex])

  const phase = phases[phaseIndex]
  const liveHr = hrSeries.length > 0 ? hrSeries[hrSeries.length - 1] : null
  latestVitalsRef.current = { hr: liveHr, spo2: liveSpo2 }
  const ageMaxHr = Math.round(computeAgeMaxHr(age, sex))
  const ceilingBpm = Math.round(computeSupramaxCeiling(ageMaxHr, 1 + supramaxPct / 100))

  useEffect(() => {
    let active = true
    initAlertsDb()
      .then(async (engine) => {
        if (!active) return
        setDbEngine(engine)
        const rows = await getAlerts()
        if (active) setHistory(rows)
      })
      .catch(() => {
        // Keep empty list if DB initialization fails
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!running) return

    const timer = window.setInterval(() => {
      setSeconds((current) => {
        if (current > 1) return current - 1

        const nextIndex = (phaseIndex + 1) % phases.length
        setPhaseIndex(nextIndex)
        return phases[nextIndex].duration
      })
    }, 1000)

    return () => window.clearInterval(timer)
  }, [phaseIndex, running])

  const handleTelemetry = useCallback(
    async (input: IncomingTelemetry) => {
      const sample = {
        hrObs: input.hrObs,
        spm: input.spm ?? 0,
        sqiHr: input.sqiHr ?? 1,
        iMet: input.iMet ?? 0.3,
        spo2: input.spo2,
        age,
        sex,
      }

      const result = await backendRef.current.processAndPersist(sample, input.dt ?? 1)
      setEvaluation(result)
      setLastPacketAt(Date.now())
      setHrSeries((prev) => [...prev.slice(-15), Math.round(input.hrObs)])
      if (typeof input.spo2 === 'number') setLiveSpo2(Math.round(input.spo2))
      if (typeof input.brpm === 'number') setLiveBrpm(Math.round(input.brpm))

      const piOk = typeof input.pi === 'number' ? input.pi >= 2.0 : true
      const spo2Low = typeof input.spo2 === 'number' && input.spo2 < 92 && piOk
      if (result.anyAlert) {
        lastTachycardiaAtRef.current = Date.now()
      }
      const anomalyDetected = result.anyAlert || spo2Low

      if (anomalyDetected) {
        if (!wasAlertActiveRef.current) {
          setDismissed(false)
          setActiveTab('Alerts')
          startAlertAlarm(
            result.anyAlert && spo2Low
              ? 'Hemodynamic Decompensation Alert'
              : result.supramaxAlert
                ? 'Supramaximal HR Alert'
                : result.rapidSpikeAlert
                  ? 'Rapid Tachycardia Spike'
                  : 'Low Blood Oxygen Alert',
            result.triggerReason ?? `HR ${Math.round(input.hrObs)} BPM | SpO₂ ${input.spo2 ?? '--'}%`,
          )
        }
        const rows = await getAlerts()
        setHistory(rows)
      } else if (wasAlertActiveRef.current) {
        stopAlertAlarm()
      }
      wasAlertActiveRef.current = anomalyDetected
    },
    [age, sex],
  )

  useEffect(() => {
    window.pushTelemetry = (sample: IncomingTelemetry) => {
      void handleTelemetry(sample)
    }
    const onEvent = (event: Event) => {
      const custom = event as CustomEvent<IncomingTelemetry>
      if (custom.detail && typeof custom.detail.hrObs === 'number') {
        void handleTelemetry(custom.detail)
      }
    }
    window.addEventListener('sports-telemetry', onEvent)
    return () => {
      delete window.pushTelemetry
      window.removeEventListener('sports-telemetry', onEvent)
    }
  }, [handleTelemetry])

  const triggerPossibleFaintingAlert = useCallback(async () => {
    unlockAlertAudio()
    faintingDeadlineRef.current = Date.now() + 15_000
    setFaintingAlertActive(true)
    setFaintingNotified(false)
    setFaintingCountdown(15)
    setDismissed(false)
    setActiveTab('Alerts')

    startCriticalLoudAlarm(
      'CRITICAL: POSSIBLE FAINTING',
      'Fall detected during/after tachycardia! Acknowledge within 15s.',
    )

    const now = new Date()
    const record: AlertRecord = {
      id: `faint-${now.getTime()}`,
      type: 'both',
      severity: 'danger',
      badge: 'CRITICAL • FALL DETECTED',
      time: `Today, ${now.toTimeString().slice(0, 5)}`,
      title: 'Possible Fainting Detected',
      detail:
        'Sudden fall/impact detected during or within 5 min after tachycardia. Acknowledge within 15s.',
      hr: liveHr ?? 180,
      spo2: liveSpo2 ?? 94,
      recovery: 'Awaiting user acknowledgement',
      createdAt: now.getTime(),
    }
    await insertAlert(record)
    const rows = await getAlerts()
    setHistory(rows)
  }, [liveHr, liveSpo2])

  useEffect(() => {
    const handleImu = (sample: ImuSample) => {
      const fell = fallDetectorRef.current.processImu(sample)
      if (!fell) return

      const inOrPostTachy =
        wasAlertActiveRef.current || Date.now() - lastTachycardiaAtRef.current <= 5 * 60 * 1000
      if (inOrPostTachy) {
        void triggerPossibleFaintingAlert()
      }
    }

    window.pushImuSample = handleImu
    const onDeviceMotion = (event: DeviceMotionEvent) => {
      const acc = event.accelerationIncludingGravity
      const rot = event.rotationRate
      if (!acc || acc.x === null || acc.y === null || acc.z === null) return
      handleImu({
        ax: acc.x,
        ay: acc.y,
        az: acc.z,
        gx: rot?.alpha ?? 0,
        gy: rot?.beta ?? 0,
        gz: rot?.gamma ?? 0,
        timestamp: Date.now(),
      })
    }
    window.addEventListener('devicemotion', onDeviceMotion)
    return () => {
      delete window.pushImuSample
      window.removeEventListener('devicemotion', onDeviceMotion)
    }
  }, [triggerPossibleFaintingAlert])

  const dispatchFaintingToContacts = useCallback(async () => {
    faintingDeadlineRef.current = null
    setFaintingCountdown(null)
    setFaintingNotified(true)
    const now = new Date()
    const vitals = latestVitalsRef.current
    const loc = await getCurrentLocationSnapshot()
    const locationLine = loc
      ? `\nLocation: ${loc.mapsUrl} (${loc.lat}, ${loc.lng})`
      : '\nLocation: unavailable'
    await sendTelegramAlert({
      id: `faint-escalate-${now.getTime()}`,
      type: 'both',
      severity: 'danger',
      badge: 'CRITICAL • POSSIBLE FAINTING',
      time: `Today, ${now.toTimeString().slice(0, 5)}`,
      title: 'POSSIBLE FAINTING — EMERGENCY ALERT',
      detail: `Fall detected during/after tachycardia attack. Check on athlete immediately!${locationLine}`,
      hr: vitals.hr ?? 180,
      spo2: vitals.spo2 ?? 94,
      recovery: 'Emergency contacts notified',
      createdAt: now.getTime(),
    })
  }, [])

  useEffect(() => {
    if (!faintingAlertActive) return

    const interval = window.setInterval(() => {
      const deadline = faintingDeadlineRef.current
      if (deadline === null) return

      const remainingSec = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
      setFaintingCountdown(remainingSec)

      if (remainingSec <= 0) {
        faintingDeadlineRef.current = null
        window.clearInterval(interval)
        void dispatchFaintingToContacts()
      }
    }, 250)

    return () => window.clearInterval(interval)
  }, [dispatchFaintingToContacts, faintingAlertActive])

  const startRecoveryFromLive = () => {
    setActiveTab('Alerts')
    setRunning(true)
  }

  const spo2AlertActive = liveSpo2 !== null && liveSpo2 < 92
  const hrAlertActive = Boolean(evaluation?.anyAlert)
  const hasActiveAlert = faintingAlertActive || hrAlertActive || spo2AlertActive

  const alertTitle = faintingAlertActive
    ? 'CRITICAL: Possible Fainting'
    : hrAlertActive && spo2AlertActive
      ? 'Hemodynamic Decompensation Alert'
      : evaluation?.supramaxAlert
        ? 'Supramaximal Heart Rate Alert'
        : evaluation?.rapidSpikeAlert
          ? 'Rapid Tachycardia Spike'
          : spo2AlertActive
            ? 'Blood Oxygen Too Low'
            : 'All Clear — Monitoring Active'

  const alertMessage = faintingAlertActive
    ? faintingNotified
      ? 'No response in 15s. Possible fainting alert sent to emergency contacts!'
      : `Fall detected during/after tachycardia! Tap Acknowledge within ${faintingCountdown ?? 0}s to cancel emergency dispatch.`
    : hasActiveAlert
      ? hrAlertActive && spo2AlertActive
        ? `${evaluation?.triggerReason ?? 'Tachycardia'} + confirmed SpO₂ drop (${liveSpo2}%). Rest immediately and seek evaluation.`
        : evaluation?.triggerReason ??
          (spo2AlertActive
            ? `SpO₂ (${liveSpo2}%) is below the 92% safety threshold. Slow down immediately.`
            : 'Abnormal physiological reading detected. Slow down immediately.')
      : lastPacketAt
        ? 'Vitals are within your personalized safety thresholds.'
        : 'Waiting for incoming sensor telemetry (window.pushTelemetry).'

  const handleDismissAlert = async () => {
    faintingDeadlineRef.current = null
    setDismissed(true)
    setFaintingAlertActive(false)
    setFaintingCountdown(null)
    setFaintingNotified(false)
    stopAlertAlarm()
    if (!hasActiveAlert || liveHr === null) return

    const now = new Date()
    const newRecord: AlertRecord = {
      id: `evt-${now.getTime()}`,
      type: hrAlertActive && spo2AlertActive ? 'both' : spo2AlertActive ? 'spo2' : 'hr',
      severity: 'recovered',
      badge: 'ACKNOWLEDGED',
      time: `Today, ${now.toTimeString().slice(0, 5)}`,
      title: alertTitle,
      detail: alertMessage,
      hr: liveHr,
      spo2: liveSpo2 ?? 96,
      recovery: running ? 'Breathing: Active' : 'Breathing: Acknowledged',
      createdAt: now.getTime(),
    }
    await insertAlert(newRecord)
    const updated = await getAlerts()
    setHistory(updated)
  }

  const toggleWebSocket = (overrideUrl?: string) => {
    if (wsRef.current) {
      wsRef.current.close()
      wsRef.current = null
      setWsConnected(false)
      setSourceStatus('WebSocket disconnected')
      return
    }

    const targetUrl = overrideUrl || wsUrl
    try {
      setSourceStatus(`Connecting to ${targetUrl}...`)
      const ws = new WebSocket(targetUrl)
      ws.onopen = () => {
        setWsConnected(true)
        setSourceStatus(`Connected: ${targetUrl}`)
      }
      ws.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data)) as IncomingTelemetry & {
            hr_bpm?: number
            ax?: number
            ay?: number
            az?: number
            gx?: number
            gy?: number
            gz?: number
            imu?: Array<{
              ax: number
              ay: number
              az: number
              gx?: number
              gy?: number
              gz?: number
            }>
          }
          if (Array.isArray(parsed.imu)) {
            const now = Date.now()
            for (const s of parsed.imu) {
              if (
                typeof s.ax === 'number' &&
                typeof s.ay === 'number' &&
                typeof s.az === 'number'
              ) {
                window.pushImuSample?.({
                  ax: s.ax,
                  ay: s.ay,
                  az: s.az,
                  gx: s.gx ?? 0,
                  gy: s.gy ?? 0,
                  gz: s.gz ?? 0,
                  timestamp: now,
                })
              }
            }
          } else if (
            typeof parsed.ax === 'number' &&
            typeof parsed.ay === 'number' &&
            typeof parsed.az === 'number'
          ) {
            window.pushImuSample?.({
              ax: parsed.ax,
              ay: parsed.ay,
              az: parsed.az,
              gx: parsed.gx ?? 0,
              gy: parsed.gy ?? 0,
              gz: parsed.gz ?? 0,
              timestamp: Date.now(),
            })
          }
          const hrObs =
            typeof parsed.hrObs === 'number'
              ? parsed.hrObs
              : typeof parsed.hr_bpm === 'number'
                ? parsed.hr_bpm
                : null
          if (hrObs !== null) {
            void handleTelemetry({ ...parsed, hrObs })
          }
        } catch {
          // Ignore malformed telemetry packets
        }
      }
      ws.onerror = () => {
        setSourceStatus('WebSocket connection error (is pnpm demo:ws running?)')
      }
      ws.onclose = () => {
        wsRef.current = null
        setWsConnected(false)
        setSourceStatus('WebSocket closed')
      }
      wsRef.current = ws
    } catch (err) {
      setSourceStatus(`WebSocket error: ${String(err)}`)
    }
  }

  useEffect(() => {
    if (demoCountdown === null) return
    if (demoCountdown <= 0) {
      setDemoCountdown(null)
      setActiveTab('Live')
      setDemoRunning(true)
      setSourceStatus('Offline Demo running (1,799 MIT-BIH samples)')
      demoStreamerRef.current.start((sample) => {
        void handleTelemetry(sample)
      })
      return
    }
    setSourceStatus(`Offline Demo starting in ${demoCountdown}s...`)
    const timer = window.setTimeout(() => {
      setDemoCountdown((prev) => (prev !== null ? prev - 1 : null))
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [demoCountdown, handleTelemetry])

  useEffect(() => {
    const streamer = demoStreamerRef.current
    return () => {
      streamer.stop()
    }
  }, [])

  const connectBleSensor = async () => {
    const nav = navigator as Navigator & {
      bluetooth?: {
        requestDevice: (opts: { filters: Array<{ services: string[] }> }) => Promise<{
          name?: string
          gatt?: {
            connect: () => Promise<{
              getPrimaryService: (s: string) => Promise<{
                getCharacteristic: (c: string) => Promise<{
                  startNotifications: () => Promise<unknown>
                  addEventListener: (
                    ev: string,
                    cb: (e: Event) => void,
                  ) => void
                }>
              }>
            }>
          }
        }>
      }
    }

    if (!nav.bluetooth) {
      setSourceStatus('Web Bluetooth unavailable here (use native Kotlin BLE bridge in APK)')
      return
    }

    try {
      setSourceStatus('Scanning for BLE Heart Rate sensor...')
      const device = await nav.bluetooth.requestDevice({
        filters: [{ services: ['heart_rate'] }],
      })
      const server = await device.gatt?.connect()
      const service = await server?.getPrimaryService('heart_rate')
      const char = await service?.getCharacteristic('heart_rate_measurement')
      await char?.startNotifications()
      char?.addEventListener('characteristicvaluechanged', (event: Event) => {
        const target = event.target as unknown as { value?: DataView }
        const data = target.value
        if (!data) return
        const flags = data.getUint8(0)
        const is16Bit = (flags & 0x01) !== 0
        const hrObs = is16Bit ? data.getUint16(1, true) : data.getUint8(1)
        void handleTelemetry({ hrObs })
      })
      setSourceStatus(`BLE connected: ${device.name || 'HR Sensor'}`)
    } catch (err) {
      setSourceStatus(`BLE cancelled/error: ${String(err)}`)
    }
  }

  const handleNavClick = (label: NavTab) => {
    unlockAlertAudio()
    setActiveTab(label)
    if (label !== 'Profile') return

    profileTapCountRef.current += 1
    if (profileTapTimerRef.current !== null) {
      window.clearTimeout(profileTapTimerRef.current)
    }
    if (profileTapCountRef.current >= 3) {
      profileTapCountRef.current = 0
      setDevMenuOpen((prev) => !prev)
      return
    }
    profileTapTimerRef.current = window.setTimeout(() => {
      profileTapCountRef.current = 0
    }, 1200)
  }

  const handleClearHistory = async () => {
    await clearAlerts()
    setHistory([])
  }

  const filteredHistory = history.filter((evt) => {
    if (historyFilter === 'all') return true
    return evt.type === historyFilter || evt.type === 'both'
  })

  const peakHr = history.length > 0 ? Math.max(...history.map((e) => e.hr)) : 0
  const lowestSpo2 = history.length > 0 ? Math.min(...history.map((e) => e.spo2)) : 0

  const hrZone =
    liveHr === null
      ? 'Awaiting signal'
      : liveHr > ceilingBpm
        ? 'Supramaximal (>115%)'
        : liveHr >= ageMaxHr * 0.85
          ? 'Zone 4-5 • High'
          : 'Zone 2-3 • Aerobic'

  const minHr = hrSeries.length > 0 ? Math.min(...hrSeries, 100) : 60
  const maxHr = hrSeries.length > 0 ? Math.max(...hrSeries, 180) : 180
  const hrRange = Math.max(1, maxHr - minHr)
  const polylinePoints =
    hrSeries.length > 1
      ? hrSeries
          .map((val, idx) => {
            const x = (idx / (hrSeries.length - 1)) * 300
            const y = 104 - ((val - minHr) / hrRange) * 88
            return `${x.toFixed(1)},${y.toFixed(1)}`
          })
          .join(' ')
      : ''

  const navItems: Array<{
    label: NavTab
    icon: 'live' | 'alert' | 'history' | 'profile'
  }> = [
    { label: 'Live', icon: 'live' },
    { label: 'Alerts', icon: 'alert' },
    { label: 'History', icon: 'history' },
    { label: 'Profile', icon: 'profile' },
  ]

  if (faintingAlertActive) {
    return (
      <main className="app-shell">
        <div className="phone">
          <section className="fall-alert-page" role="alertdialog" aria-live="assertive">
            <div className="fall-alert-card">
              <span className="fall-alert-badge">
                <Icon name="alert" size={16} />
                <span>CRITICAL FALL ALERT</span>
              </span>

              <Heading level={1} className="fall-alert-title">
                POSSIBLE FAINTING DETECTED
              </Heading>

              <p className="fall-alert-message">
                {faintingNotified
                  ? 'Emergency alert has been sent to your selected contacts.'
                  : 'A sudden fall was detected during or after a tachycardia episode. Tap Acknowledge to cancel sending to your emergency contacts.'}
              </p>

              <div className="fall-alert-countdown">
                {faintingNotified ? 'SENT' : `${faintingCountdown ?? 0}s`}
              </div>

              <div className="fall-alert-metrics">
                <span>HR: {liveHr ?? '--'} BPM</span>
                <span>•</span>
                <span>SpO₂: {liveSpo2 ?? '--'}%</span>
              </div>
            </div>

            <div className="fall-alert-actions">
              <Button
                className="fall-send-btn"
                disabled={faintingNotified}
                onClick={() => void dispatchFaintingToContacts()}
              >
                {faintingNotified
                  ? 'Emergency Contacts Notified'
                  : 'Send Alert to Emergency Contacts Now'}
              </Button>
              <Button className="fall-ack-btn" onClick={() => void handleDismissAlert()}>
                Acknowledge &amp; Cancel Alarm
              </Button>
            </div>
          </section>
        </div>
      </main>
    )
  }

  return (
    <main className="app-shell">
      <div className="phone">
        <div className="hex-bg" aria-hidden="true" />

        <header className="top-bar">
          <Heading level={1}>{activeTab === 'Live' ? 'Live Monitor' : activeTab}</Heading>
          {activeTab === 'Alerts' && (
            <span className={`live-chip ${hasActiveAlert ? '' : 'is-paused'}`}>
              <span className="live-dot" aria-hidden="true" />
              <span>{hasActiveAlert ? 'ALERT ACTIVE' : 'MONITORING'}</span>
            </span>
          )}
          {activeTab === 'Live' && (
            <span className={`live-chip ${lastPacketAt ? '' : 'is-paused'}`}>
              <span className="live-dot" aria-hidden="true" />
              <span>{lastPacketAt ? 'RECEIVING' : 'AWAITING DATA'}</span>
            </span>
          )}
          {activeTab === 'History' && (
            <div className="state-tabs" role="tablist" aria-label="History filter">
              {(['all', 'hr', 'spo2'] as HistoryFilter[]).map((key) => (
                <Button
                  key={key}
                  role="tab"
                  aria-selected={historyFilter === key}
                  className={historyFilter === key ? 'active' : ''}
                  onClick={() => setHistoryFilter(key)}
                >
                  {key === 'all' ? 'All' : key === 'hr' ? 'HR' : 'SpO₂'}
                </Button>
              ))}
            </div>
          )}
        </header>

        <div className="screen-content">
          {activeTab === 'Alerts' && (
            <>
              <section className="alert-banner" aria-live="polite">
                <span className="status-chip">
                  <Icon name="alert" size={14} />
                  <span>
                    {faintingAlertActive
                      ? faintingCountdown !== null
                        ? `CRITICAL • ${faintingCountdown}S TO NOTIFY`
                        : 'CRITICAL • CONTACTS NOTIFIED'
                      : hasActiveAlert
                        ? evaluation?.supramaxAlert
                          ? `SUPRAMAX • ${Math.round(evaluation.supramaxDurationSec)}S`
                          : 'DANGER • ANOMALY'
                        : 'STANDBY'}
                  </span>
                </span>
                <Heading level={2}>{alertTitle}</Heading>
                <p className="alert-message">{alertMessage}</p>

                <div className="metric-grid">
                  <Metric
                    icon="heart"
                    label="HEART RATE"
                    value={liveHr !== null ? String(liveHr) : '--'}
                    unit="BPM"
                    baseline={`Ceiling: ${ceilingBpm}`}
                    active={hrAlertActive}
                  />
                  <Metric
                    icon="oxygen"
                    label="BLOOD OXYGEN"
                    value={liveSpo2 !== null ? String(liveSpo2) : '--'}
                    unit="%"
                    baseline="Min: 92%"
                    active={spo2AlertActive}
                  />
                </div>
              </section>

              <section className="breathing-card">
                <div className="breathing-heading">
                  <Heading level={3}>Slow down, do Recovery breathing</Heading>
                  <p>Slow your pace and follow the rhythm.</p>
                </div>

                <div className="pacer-row">
                  <div
                    className={`pacer-circle ${running ? phase.name.toLowerCase() : ''}`}
                    aria-live="polite"
                  >
                    <span>{running ? `${phase.name} ${seconds}S` : 'READY'}</span>
                  </div>
                  <Button
                    className="primary-button"
                    onClick={() => setRunning((current) => !current)}
                  >
                    <Icon name={running ? 'pause' : 'play'} size={16} />
                    <span>{running ? 'Pause Breathing' : 'Start Breathing'}</span>
                  </Button>
                </div>
              </section>

              <Button
                className="dismiss-button"
                disabled={dismissed || !hasActiveAlert}
                onClick={() => void handleDismissAlert()}
              >
                {dismissed
                  ? 'Alert Acknowledged'
                  : hasActiveAlert
                    ? 'Acknowledge & Dismiss'
                    : 'No Active Alert'}
              </Button>
            </>
          )}

          {activeTab === 'Live' && (
            <>
              <section className="section-card">
                <div className="section-header">
                  <Heading level={2}>Real-Time Telemetry</Heading>
                  <span className={`live-chip ${lastPacketAt ? '' : 'is-paused'}`}>
                    <span className="live-dot" aria-hidden="true" />
                    <span>{lastPacketAt ? 'LIVE' : 'WAITING'}</span>
                  </span>
                </div>

                <div className="metric-grid">
                  <Metric
                    icon="heart"
                    label="HEART RATE"
                    value={liveHr !== null ? String(liveHr) : '--'}
                    unit="BPM"
                    baseline={hrZone}
                    active={hrAlertActive}
                  />
                  <Metric
                    icon="oxygen"
                    label="BLOOD OXYGEN"
                    value={liveSpo2 !== null ? String(liveSpo2) : '--'}
                    unit="%"
                    baseline="Min: 92%"
                    active={spo2AlertActive}
                  />
                  <Metric
                    icon="heart"
                    label="RESPIRATION"
                    value={liveBrpm !== null ? String(liveBrpm) : '--'}
                    unit="BRPM"
                    baseline="Target: 12-20"
                    active={false}
                  />
                  <Metric
                    icon="oxygen"
                    label={`${100 + supramaxPct}% CEILING`}
                    value={String(ceilingBpm)}
                    unit="BPM"
                    baseline={
                      liveHr !== null
                        ? `Margin: ${ceilingBpm - liveHr >= 0 ? `+${ceilingBpm - liveHr}` : ceilingBpm - liveHr}`
                        : `HRmax: ${ageMaxHr}`
                    }
                    active={liveHr !== null && liveHr > ceilingBpm}
                  />
                </div>
              </section>

              <section className="section-card is-grow">
                <div className="section-header">
                  <Heading level={2}>Heart Rate Trend</Heading>
                  <span className="history-time">
                    {hrSeries.length > 0 ? `${hrSeries.length} samples` : 'No signal'}
                  </span>
                </div>

                <div className="waveform-wrap">
                  <svg
                    className="waveform-svg"
                    viewBox="0 0 300 112"
                    preserveAspectRatio="none"
                    aria-label="Live heart rate trend"
                  >
                    {polylinePoints && (
                      <polyline
                        fill="none"
                        stroke="#0d9488"
                        strokeWidth="3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        points={polylinePoints}
                      />
                    )}
                  </svg>
                  <div className="waveform-caption">
                    <span>Min: {hrSeries.length > 0 ? Math.min(...hrSeries) : '--'} BPM</span>
                    <span>Now: {liveHr ?? '--'} BPM</span>
                    <span>Max: {hrSeries.length > 0 ? Math.max(...hrSeries) : '--'} BPM</span>
                  </div>
                </div>

                <Button className="primary-button" onClick={startRecoveryFromLive}>
                  <Icon name="play" size={16} />
                  <span>Open Recovery Breathing</span>
                </Button>
              </section>
            </>
          )}

          {activeTab === 'History' && (
            <>
              <section className="section-card">
                <div className="section-header">
                  <Heading level={2}>Session Summary</Heading>
                  <span className="history-time">{filteredHistory.length} Events</span>
                </div>
                <div className="metric-grid">
                  <Metric
                    icon="heart"
                    label="PEAK HR"
                    value={peakHr > 0 ? String(peakHr) : '--'}
                    unit="BPM"
                    baseline={history[0]?.time ?? 'No events'}
                    active={false}
                  />
                  <Metric
                    icon="oxygen"
                    label="LOWEST SpO₂"
                    value={lowestSpo2 > 0 ? String(lowestSpo2) : '--'}
                    unit="%"
                    baseline={history[0]?.time ?? 'No events'}
                    active={false}
                  />
                </div>
              </section>

              <section className="history-list" aria-label="Alert history">
                {filteredHistory.length === 0 ? (
                  <div className="section-card">
                    <p className="history-detail">
                      No stored alerts yet. Acknowledge an alert on the Alerts tab to save it to
                      local SQLite storage.
                    </p>
                  </div>
                ) : (
                  filteredHistory.map((evt) => (
                    <article
                      key={evt.id}
                      className={`history-item ${
                        evt.severity === 'warning'
                          ? 'is-warning'
                          : evt.severity === 'recovered'
                            ? 'is-recovered'
                            : ''
                      }`}
                    >
                      <div className="history-top">
                        <span className="history-badge">{evt.badge}</span>
                        <span className="history-time">{evt.time}</span>
                      </div>
                      <h3 className="history-title">{evt.title}</h3>
                      <p className="history-detail">{evt.detail}</p>
                      <div className="history-meta">
                        <span>HR {evt.hr} BPM • SpO₂ {evt.spo2}%</span>
                        <span>•</span>
                        <span>{evt.recovery}</span>
                      </div>
                    </article>
                  ))
                )}
              </section>

              {history.length > 0 && (
                <Button className="dismiss-button" onClick={() => void handleClearHistory()}>
                  Clear Stored History
                </Button>
              )}
            </>
          )}

          {activeTab === 'Profile' && (
            <section className="section-card is-grow">
              <div className="section-header">
                <Heading level={2}>Athlete Profile</Heading>
                <span className="history-time">
                  {sex === 'female' && age >= 35 ? 'Gulati Formula' : 'Tanaka Formula'}
                </span>
              </div>
              <div className="profile-list">
                <div className="profile-menu">
                  <div className="profile-menu-label">
                    <span>Age</span>
                    <span className="profile-menu-sub">{age} years</span>
                  </div>
                  <div className="profile-stepper">
                    <Button
                      className="profile-stepper-btn"
                      aria-label="Decrease age"
                      onClick={() => setAge((prev) => Math.max(10, prev - 1))}
                    >
                      −
                    </Button>
                    <select
                      className="profile-age-select"
                      value={age}
                      onChange={(e) => setAge(Number(e.target.value))}
                      aria-label="Select athlete age"
                    >
                      {Array.from({ length: 91 }, (_, i) => i + 10).map((yr) => (
                        <option key={yr} value={yr}>
                          {yr} years
                        </option>
                      ))}
                    </select>
                    <Button
                      className="profile-stepper-btn"
                      aria-label="Increase age"
                      onClick={() => setAge((prev) => Math.min(100, prev + 1))}
                    >
                      +
                    </Button>
                  </div>
                </div>

                <div className="profile-menu">
                  <div className="profile-menu-label">
                    <span>Biological Sex</span>
                    <span className="profile-menu-sub">Synced to Backend</span>
                  </div>
                  <div className="profile-segmented" role="group" aria-label="Select biological sex">
                    <Button
                      className={sex === 'male' ? 'active' : ''}
                      aria-pressed={sex === 'male'}
                      onClick={() => setSex('male')}
                    >
                      Male
                    </Button>
                    <Button
                      className={sex === 'female' ? 'active' : ''}
                      aria-pressed={sex === 'female'}
                      onClick={() => setSex('female')}
                    >
                      Female
                    </Button>
                  </div>
                </div>

                <div className="profile-row">
                  <span>Age-Predicted HRmax</span>
                  <strong>{ageMaxHr} BPM</strong>
                </div>
                <div className="profile-row">
                  <span>+{supramaxPct}% Supramax Ceiling</span>
                  <strong>{ceilingBpm} BPM</strong>
                </div>
                <div className="profile-row">
                  <span>SpO₂ Alert Threshold</span>
                  <strong>&lt; 92.0 %</strong>
                </div>
                <div className="profile-row">
                  <span>Local Database Engine</span>
                  <strong>{dbEngine === 'sqlite' ? 'SQLite (Native APK)' : 'Web Fallback'}</strong>
                </div>

                <div className="profile-menu">
                  <div className="profile-menu-label">
                    <span>Telegram Emergency Alerts</span>
                    <Button
                      className="tg-add-btn"
                      onClick={() =>
                        setTgConfig((prev) => ({ ...prev, enabled: !prev.enabled }))
                      }
                    >
                      {tgConfig.enabled ? 'Enabled' : 'Disabled'}
                    </Button>
                  </div>

                  <input
                    className="tg-input"
                    type="password"
                    placeholder="Paste @BotFather API Token"
                    value={tgConfig.botToken}
                    onChange={(e) =>
                      setTgConfig((prev) => ({ ...prev, botToken: e.target.value }))
                    }
                    aria-label="Telegram bot token"
                  />

                  <div className="tg-add-row">
                    <input
                      className="tg-input"
                      type="text"
                      placeholder="Contact Name"
                      value={newContactName}
                      onChange={(e) => setNewContactName(e.target.value)}
                      aria-label="Contact name"
                    />
                    <input
                      className="tg-input"
                      type="text"
                      placeholder="Chat ID (e.g. 123456789)"
                      value={newContactChatId}
                      onChange={(e) => setNewContactChatId(e.target.value)}
                      aria-label="Telegram chat ID"
                    />
                    <Button
                      className="tg-add-btn"
                      onClick={() => {
                        if (!newContactChatId.trim()) return
                        setTgConfig((prev) => ({
                          ...prev,
                          contacts: [
                            ...prev.contacts,
                            {
                              id: `tg-${Date.now()}`,
                              name: newContactName.trim() || 'Contact',
                              chatId: newContactChatId.trim(),
                              enabled: true,
                            },
                          ],
                        }))
                        setNewContactName('')
                        setNewContactChatId('')
                      }}
                    >
                      Add
                    </Button>
                  </div>

                  {tgConfig.contacts.map((contact) => (
                    <div key={contact.id} className="tg-contact-row">
                      <label className="tg-contact-main">
                        <input
                          type="checkbox"
                          checked={contact.enabled}
                          onChange={() =>
                            setTgConfig((prev) => ({
                              ...prev,
                              contacts: prev.contacts.map((c) =>
                                c.id === contact.id ? { ...c, enabled: !c.enabled } : c,
                              ),
                            }))
                          }
                        />
                        <span>
                          <strong>{contact.name}</strong> ({contact.chatId})
                        </span>
                      </label>
                      <Button
                        className="tg-remove-btn"
                        onClick={() =>
                          setTgConfig((prev) => ({
                            ...prev,
                            contacts: prev.contacts.filter((c) => c.id !== contact.id),
                          }))
                        }
                      >
                        Remove
                      </Button>
                    </div>
                  ))}

                  <Button
                    className="primary-button"
                    onClick={async () => {
                      setTgStatus('Sending test message...')
                      const res = await sendTestTelegramMessage(tgConfig)
                      if (res.errors.length > 0) {
                        setTgStatus(`Sent: ${res.sent} | Failed: ${res.failed} (${res.errors[0]})`)
                      } else {
                        setTgStatus(`Test sent to ${res.sent} selected contact(s).`)
                      }
                    }}
                  >
                    Send Test Telegram Alert
                  </Button>
                  {tgStatus && <p className="tg-status">{tgStatus}</p>}
                </div>

                {devMenuOpen && (
                  <div className="profile-menu">
                    <div className="profile-menu-label">
                      <span>Developer Data Source</span>
                      <span className="profile-menu-sub">Secret Menu (3-Tap)</span>
                    </div>

                    <div className="profile-segmented" role="group" aria-label="Select data source">
                      <Button
                        className={dataSource === 'websocket' ? 'active' : ''}
                        onClick={() => setDataSource('websocket')}
                      >
                        WebSocket
                      </Button>
                      <Button
                        className={dataSource === 'ble' ? 'active' : ''}
                        onClick={() => setDataSource('ble')}
                      >
                        BLE Sensor
                      </Button>
                    </div>

                    {dataSource === 'websocket' ? (
                      <>
                        <input
                          className="tg-input"
                          type="text"
                          value={wsUrl}
                          onChange={(e) => setWsUrl(e.target.value)}
                          placeholder="ws://192.168.1.50:8000/ws/telemetry"
                          aria-label="WebSocket URL"
                        />
                        <Button className="primary-button" onClick={() => toggleWebSocket()}>
                          {wsConnected ? 'Disconnect WebSocket' : 'Connect WebSocket'}
                        </Button>
                      </>
                    ) : (
                      <Button className="primary-button" onClick={() => void connectBleSensor()}>
                        Connect BLE HR Sensor
                      </Button>
                    )}

                    <Button
                      className="primary-button"
                      onClick={() => {
                        unlockAlertAudio()
                        if (demoRunning) {
                          demoStreamerRef.current.stop()
                          setDemoRunning(false)
                          setSourceStatus('Offline Demo stopped')
                        } else if (demoCountdown !== null) {
                          setDemoCountdown(null)
                          setSourceStatus('Demo countdown cancelled')
                        } else {
                          setDemoCountdown(15)
                        }
                      }}
                    >
                      {demoRunning
                        ? 'Stop Packaged Demo'
                        : demoCountdown !== null
                          ? `Cancel Demo (${demoCountdown}s)`
                          : 'Run Packaged Demo (15s)'}
                    </Button>

                    <div className="profile-menu-label">
                      <span>Trigger Threshold (+% HRmax)</span>
                      <span className="profile-menu-sub">
                        +{supramaxPct}% ({100 + supramaxPct}% • {ceilingBpm} BPM)
                      </span>
                    </div>
                    <input
                      className="dev-slider"
                      type="range"
                      min={0}
                      max={30}
                      step={1}
                      value={supramaxPct}
                      onChange={(e) => setSupramaxPct(Number(e.target.value))}
                      aria-label="Supramax trigger percentage above HRmax"
                    />

                    <div className="profile-menu-label">
                      <span>Fall Sensitivity (Fainting)</span>
                      <span className="profile-menu-sub">
                        Level {fallSensitivity}/10 ({fallDetectorRef.current.getThresholds().impactG}g)
                      </span>
                    </div>
                    <input
                      className="dev-slider"
                      type="range"
                      min={1}
                      max={10}
                      step={1}
                      value={fallSensitivity}
                      onChange={(e) => setFallSensitivity(Number(e.target.value))}
                      aria-label="Fall detector sensitivity"
                    />

                    <Button
                      className="primary-button"
                      onClick={() => void triggerPossibleFaintingAlert()}
                    >
                      Test Fall / Fainting Alert
                    </Button>

                    <div className="profile-segmented">
                      <Button
                        onClick={() => {
                          unlockAlertAudio()
                          startAlertAlarm('Test Alarm', 'Background audio check')
                        }}
                      >
                        Test Alarm
                      </Button>
                      <Button onClick={() => stopAlertAlarm()}>Stop Alarm</Button>
                    </div>

                    <p className="tg-status">Status: {sourceStatus}</p>
                  </div>
                )}
              </div>
            </section>
          )}
        </div>

        <nav className="bottom-nav" aria-label="Primary navigation">
          {navItems.map((item) => (
            <Button
              key={item.label}
              className={activeTab === item.label ? 'active' : ''}
              aria-current={activeTab === item.label ? 'page' : undefined}
              onClick={() => handleNavClick(item.label)}
            >
              <Icon name={item.icon} size={20} />
              <span>{item.label}</span>
            </Button>
          ))}
        </nav>
      </div>
    </main>
  )
}