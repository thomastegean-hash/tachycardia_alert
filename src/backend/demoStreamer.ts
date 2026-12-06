import demoSamples from '../../demo-data/862_1hz.json'

export interface DemoSamplePayload {
  hrObs: number
  spo2: number
  pi: number
  brpm: number
  spm: number
  sqiHr: number
  iMet: number
  sec: number
}

/**
 * In-app offline 1 Hz telemetry streamer bundled from `demo-data/862_1hz.json`.
 * Works inside the Android APK with zero network or PC dependency.
 */
export class DemoStreamer {
  private timer: number | null = null
  private index = 0
  private spo2 = 98.0
  private prolongedTachySec = 0

  public isRunning(): boolean {
    return this.timer !== null
  }

  public start(onSample: (sample: DemoSamplePayload) => void, intervalMs = 1000): void {
    if (this.timer !== null) return
    this.index = 0
    this.spo2 = 98.0
    this.prolongedTachySec = 0

    const emitNext = () => {
      const row = demoSamples[this.index % demoSamples.length]
      const hr = Number(row.hr_bpm)

      if (hr > 185 || (hr > 170 && this.prolongedTachySec >= 8)) {
        this.prolongedTachySec += 1
        this.spo2 = Math.max(89, this.spo2 - 0.65)
      } else if (hr > 170) {
        this.prolongedTachySec += 1
        this.spo2 = Math.max(95.5, this.spo2 - 0.15)
      } else {
        this.prolongedTachySec = Math.max(0, this.prolongedTachySec - 2)
        this.spo2 = Math.min(98.5, this.spo2 + 0.4)
      }

      const pi = hr > 180 ? 2.4 : 3.2
      const brpm = Math.round(Math.min(30, Math.max(14, 12 + (hr - 60) * 0.08)))

      onSample({
        hrObs: hr,
        spo2: Number(this.spo2.toFixed(1)),
        pi,
        brpm,
        spm: 0,
        sqiHr: 0.98,
        iMet: 0.2,
        sec: row.sec,
      })

      this.index += 1
    }

    emitNext()
    this.timer = window.setInterval(emitNext, intervalMs)
  }

  public stop(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer)
      this.timer = null
    }
  }
}
