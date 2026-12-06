import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const port = Number(process.env.WS_PORT || 8000)
const dataPath = process.argv[2] || path.join(__dirname, '862_1hz.json')
const intervalMs = Number(process.env.DEMO_INTERVAL_MS || 1000)

const raw = fs.readFileSync(dataPath, 'utf8')
const samples = JSON.parse(raw)

const wss = new WebSocketServer({ port, path: '/ws/telemetry' })

console.log(
  `Demo WebSocket listening on ws://localhost:${port}/ws/telemetry (${samples.length} samples from ${path.basename(dataPath)})`,
)

wss.on('connection', (ws) => {
  let index = 0
  let spo2 = 98.0
  let prolongedTachySec = 0
  console.log('Client connected to demo telemetry stream')

  const sendNext = () => {
    if (ws.readyState !== ws.OPEN) return
    const row = samples[index % samples.length]
    const hr = Number(row.hr_bpm)

    // SpO2 stays normal (96-99%) initially during tachycardia; only drops after
    // extreme (>185 bpm) or prolonged (>8s >170 bpm) tachycardia (diastolic filling collapse).
    if (hr > 185 || (hr > 170 && prolongedTachySec >= 8)) {
      prolongedTachySec += 1
      spo2 = Math.max(89, spo2 - 0.65)
    } else if (hr > 170) {
      prolongedTachySec += 1
      spo2 = Math.max(95.5, spo2 - 0.15)
    } else {
      prolongedTachySec = Math.max(0, prolongedTachySec - 2)
      spo2 = Math.min(98.5, spo2 + 0.4)
    }

    const pi = hr > 180 ? 2.4 : 3.2
    const brpm = Math.round(Math.min(30, Math.max(14, 12 + (hr - 60) * 0.08)))

    const payload = {
      hrObs: hr,
      spo2: Number(spo2.toFixed(1)),
      pi,
      brpm,
      spm: 0,
      sqiHr: 0.98,
      iMet: 0.2,
      sec: row.sec,
    }
    ws.send(JSON.stringify(payload))
    index += 1
  }

  sendNext()
  const timer = setInterval(sendNext, intervalMs)

  ws.on('close', () => {
    clearInterval(timer)
    console.log('Client disconnected from demo telemetry stream')
  })
})
