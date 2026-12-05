import { insertAlert, type AlertRecord } from '../db/alertsDb'
import { sendTelegramAlert } from './telegramNotifier'
import {
  FORMULA_CONFIG,
  computeAgeMaxHr,
  computeLaggingBaseline,
  computeSmoothedHr,
  computeSupramaxCeiling,
  isCadenceLocked,
  isSpikeConditionMet,
  isValidHr,
  updateSupramaxAccumulator,
  type BiologicalSex,
} from './tachycardiaFormulas'

export interface AthleteProfile {
  age: number
  sex: BiologicalSex
}

export interface TelemetrySample {
  hrObs: number
  spm: number
  sqiHr: number
  iMet: number
  spo2?: number
  age?: number
  sex?: BiologicalSex
}

export interface TachycardiaEvaluation {
  validHr: boolean
  cadenceLocked: boolean
  rapidSpikeAlert: boolean
  supramaxAlert: boolean
  anyAlert: boolean
  spikeDeltaBpm: number
  spikeThresholdBpm: number
  spikeHoldSec: number
  ageMaxHrBpm: number
  ceilingBpm: number
  supramaxDurationSec: number
  triggerReason: string | null
}

/**
 * Stateful Android telemetry processor that evaluates incoming 1 Hz samples
 * against the 3-stage tachycardia formulas and logs triggered alerts to SQLite.
 */
export class TachycardiaBackend {
  private hrBuffer: number[] = []
  private spikeHoldSec = 0
  private supramaxAccumSec = 0
  private lastPersistedAt = 0
  private readonly persistCooldownMs = 30_000
  private profile: AthleteProfile = { age: 30, sex: 'male' }
  private supramaxPct = 15

  /** Updates the supramaximal trigger percentage above HRmax (0-30%). */
  public setSupramaxPct(pct: number): void {
    this.supramaxPct = Math.max(0, Math.min(30, Math.round(pct)))
  }

  /** Returns the current supramaximal trigger percentage above HRmax. */
  public getSupramaxPct(): number {
    return this.supramaxPct
  }

  /** Updates the athlete profile used by the tachycardia formulas. */
  public setProfile(profile: AthleteProfile): void {
    this.profile = {
      age: Math.max(10, Math.min(100, Math.round(profile.age))),
      sex: profile.sex,
    }
  }

  /** Returns the current athlete profile stored in the backend. */
  public getProfile(): AthleteProfile {
    return { ...this.profile }
  }

  /** Resets rolling buffers and persistence timers (e.g. on new workout session). */
  public reset(): void {
    this.hrBuffer = []
    this.spikeHoldSec = 0
    this.supramaxAccumSec = 0
    this.lastPersistedAt = 0
  }

  /**
   * Processes a single telemetry sample (default dt = 1 second).
   * Freezes spike and supramaximal timers if ValidHR(t) = 0.
   */
  public processSample(sample: TelemetrySample, dt = 1): TachycardiaEvaluation {
    const age = sample.age ?? this.profile.age
    const sex = sample.sex ?? this.profile.sex
    const ageMaxHr = computeAgeMaxHr(age, sex)
    const ceiling = computeSupramaxCeiling(ageMaxHr, 1 + this.supramaxPct / 100)
    const cadenceLocked = isCadenceLocked(sample.hrObs, sample.spm)
    const valid = isValidHr(sample.hrObs, sample.spm, sample.sqiHr)

    if (!valid) {
      return this.buildResult({
        validHr: false,
        cadenceLocked,
        spikeDeltaBpm: 0,
        spikeThresholdBpm: 0,
        ageMaxHr,
        ceiling,
      })
    }

    this.hrBuffer.push(sample.hrObs)
    if (this.hrBuffer.length > FORMULA_CONFIG.bufferSizeSec) {
      this.hrBuffer.shift()
    }

    let spikeDeltaBpm = 0
    let spikeThresholdBpm = 0

    if (this.hrBuffer.length >= FORMULA_CONFIG.minBufferForSpikeSec) {
      const hrNow = computeSmoothedHr(this.hrBuffer)
      const hrBase = computeLaggingBaseline(this.hrBuffer)
      const spikeCheck = isSpikeConditionMet(hrNow, hrBase, sample.iMet)

      spikeDeltaBpm = spikeCheck.deltaBpm
      spikeThresholdBpm = spikeCheck.thresholdBpm

      if (spikeCheck.isSpike) {
        this.spikeHoldSec += dt
      } else {
        this.spikeHoldSec = Math.max(0, this.spikeHoldSec - dt)
      }
    }

    this.supramaxAccumSec = updateSupramaxAccumulator(
      this.supramaxAccumSec,
      sample.hrObs,
      ceiling,
      dt,
    )

    return this.buildResult({
      validHr: true,
      cadenceLocked: false,
      spikeDeltaBpm,
      spikeThresholdBpm,
      ageMaxHr,
      ceiling,
    })
  }

  /**
   * Evaluates a sample and persists a new alert row to local SQLite if an alert
   * is active and the cooldown window has elapsed.
   */
  public async processAndPersist(
    sample: TelemetrySample,
    dt = 1,
  ): Promise<TachycardiaEvaluation> {
    const result = this.processSample(sample, dt)
    const now = Date.now()

    if (result.anyAlert && now - this.lastPersistedAt >= this.persistCooldownMs) {
      this.lastPersistedAt = now
      const spo2 = sample.spo2 ?? 96
      const hasSpo2Alert = spo2 < 92

      const record: AlertRecord = {
        id: `evt-${now}`,
        type: hasSpo2Alert ? 'both' : 'hr',
        severity: 'danger',
        badge: result.supramaxAlert
          ? `SUPRAMAX • ${Math.round(result.supramaxDurationSec)}S`
          : `SPIKE • +${result.spikeDeltaBpm} BPM`,
        time: `Today, ${new Date(now).toTimeString().slice(0, 5)}`,
        title: result.supramaxAlert
          ? 'Supramaximal Heart Rate Alert'
          : 'Rapid Tachycardia Spike',
        detail: result.triggerReason ?? 'Heart rate exceeded safe threshold.',
        hr: Math.round(sample.hrObs),
        spo2: Math.round(spo2),
        recovery: 'Breathing: Recommended',
        createdAt: now,
      }

      await insertAlert(record)
      void sendTelegramAlert(record)
    }

    return result
  }

  private buildResult(params: {
    validHr: boolean
    cadenceLocked: boolean
    spikeDeltaBpm: number
    spikeThresholdBpm: number
    ageMaxHr: number
    ceiling: number
  }): TachycardiaEvaluation {
    const rapidSpikeAlert = this.spikeHoldSec >= FORMULA_CONFIG.spikeHoldRequiredSec
    const supramaxAlert = this.supramaxAccumSec > FORMULA_CONFIG.supramaxRequiredSec
    const anyAlert = rapidSpikeAlert || supramaxAlert

    const pctLabel = 100 + this.supramaxPct
    let triggerReason: string | null = null
    if (rapidSpikeAlert && supramaxAlert) {
      triggerReason = `+${Math.round(params.spikeDeltaBpm)} BPM spike & >${pctLabel}% HRmax (${Math.round(params.ceiling)} BPM) for ${Math.round(this.supramaxAccumSec)}s`
    } else if (rapidSpikeAlert) {
      triggerReason = `+${Math.round(params.spikeDeltaBpm)} BPM Rapid Spike (held ${Math.round(this.spikeHoldSec)}s)`
    } else if (supramaxAlert) {
      triggerReason = `>${pctLabel}% Age HRmax (${Math.round(params.ceiling)} BPM) for ${Math.round(this.supramaxAccumSec)}s`
    }

    return {
      validHr: params.validHr,
      cadenceLocked: params.cadenceLocked,
      rapidSpikeAlert,
      supramaxAlert,
      anyAlert,
      spikeDeltaBpm: Math.round(params.spikeDeltaBpm),
      spikeThresholdBpm: Math.round(params.spikeThresholdBpm),
      spikeHoldSec: this.spikeHoldSec,
      ageMaxHrBpm: Math.round(params.ageMaxHr),
      ceilingBpm: Math.round(params.ceiling),
      supramaxDurationSec: this.supramaxAccumSec,
      triggerReason,
    }
  }
}
