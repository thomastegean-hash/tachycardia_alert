/**
 * Pure mathematical constants and formulas for 3-stage tachycardia detection.
 * Edit thresholds, window sizes, and regression coefficients here without
 * touching the stateful backend runner in `tachycardiaBackend.ts`.
 */

export type BiologicalSex = 'male' | 'female'

export const FORMULA_CONFIG = {
  // Stage 1: Cadence-lock & signal quality gate
  cadenceLockMinSpm: 130,
  cadenceLockMaxDiffBpm: 3,
  minValidSqi: 0.75,

  // Stage 2: Rapid-onset tachycardia spike
  bufferSizeSec: 16,
  minBufferForSpikeSec: 12,
  recentSmoothWindowSec: 3,
  lagExcludeRecentSec: 7,
  baseSpikeJumpBpm: 30,
  workloadSlopeBpm: 15,
  minSpikeAbsoluteHrBpm: 120,
  spikeHoldRequiredSec: 5,

  // Stage 3: Age-predicted HR_max & +15% supramaximal ceiling
  tanakaIntercept: 208,
  tanakaAgeSlope: 0.7,
  gulatiIntercept: 206,
  gulatiAgeSlope: 0.88,
  gulatiMinAge: 35,
  supramaxMultiplier: 1.15,
  supramaxRequiredSec: 15,
  supramaxDecayRate: 2,
} as const

/** Clamps a numeric value to [min, max]. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * Stage 1A: Detects optical wrist-sensor cadence lock onto footsteps.
 * True when cadence > 130 SPM and observed HR is within ±3 BPM of SPM.
 */
export function isCadenceLocked(hrObs: number, spm: number): boolean {
  return (
    spm > FORMULA_CONFIG.cadenceLockMinSpm &&
    Math.abs(hrObs - spm) <= FORMULA_CONFIG.cadenceLockMaxDiffBpm
  )
}

/**
 * Stage 1B: ValidHR(t) gate combining PPG signal quality index and cadence-lock check.
 */
export function isValidHr(hrObs: number, spm: number, sqiHr: number): boolean {
  return sqiHr >= FORMULA_CONFIG.minValidSqi && !isCadenceLocked(hrObs, spm)
}

/**
 * Stage 2A: Computes the 3-second smoothed heart rate from the tail of the buffer.
 */
export function computeSmoothedHr(buffer: readonly number[]): number {
  const recent = buffer.slice(-FORMULA_CONFIG.recentSmoothWindowSec)
  if (recent.length === 0) return 0
  return recent.reduce((sum, val) => sum + val, 0) / recent.length
}

/**
 * Stage 2B: Computes the median of the lagging baseline window (excluding recent 7s).
 */
export function computeLaggingBaseline(buffer: readonly number[]): number {
  const lagSlice = buffer.slice(0, -FORMULA_CONFIG.lagExcludeRecentSec)
  if (lagSlice.length === 0) return 0
  const sorted = [...lagSlice].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

/**
 * Stage 2C: Workload-adjusted spike jump threshold (30 + 15 * clamp(iMet, 0, 1)).
 */
export function computeSpikeThreshold(iMet: number): number {
  return FORMULA_CONFIG.baseSpikeJumpBpm + FORMULA_CONFIG.workloadSlopeBpm * clamp(iMet, 0, 1)
}

/**
 * Stage 2D: Evaluates whether instantaneous jump meets the spike condition.
 */
export function isSpikeConditionMet(
  hrNow: number,
  hrBase: number,
  iMet: number,
): { isSpike: boolean; deltaBpm: number; thresholdBpm: number } {
  const deltaBpm = hrNow - hrBase
  const thresholdBpm = computeSpikeThreshold(iMet)
  const isSpike = deltaBpm >= thresholdBpm && hrNow > FORMULA_CONFIG.minSpikeAbsoluteHrBpm
  return { isSpike, deltaBpm, thresholdBpm }
}

/**
 * Stage 3A: Age-predicted HR_max using Gulati (female >= 35) or Tanaka regressions.
 */
export function computeAgeMaxHr(age: number, sex: BiologicalSex): number {
  if (sex === 'female' && age >= FORMULA_CONFIG.gulatiMinAge) {
    return FORMULA_CONFIG.gulatiIntercept - FORMULA_CONFIG.gulatiAgeSlope * age
  }
  return FORMULA_CONFIG.tanakaIntercept - FORMULA_CONFIG.tanakaAgeSlope * age
}

/**
 * Stage 3B: Supramaximal ceiling ((1 + pct/100) * HR_max,age, default 1.15).
 */
export function computeSupramaxCeiling(
  ageMaxHr: number,
  multiplier: number = FORMULA_CONFIG.supramaxMultiplier,
): number {
  return multiplier * ageMaxHr
}

/**
 * Stage 3C: Leaky persistence accumulator (+dt when above ceiling, -2*dt when below).
 */
export function updateSupramaxAccumulator(
  currentSec: number,
  hrObs: number,
  ceilingBpm: number,
  dt: number,
): number {
  if (hrObs > ceilingBpm) {
    return currentSec + dt
  }
  return Math.max(0, currentSec - FORMULA_CONFIG.supramaxDecayRate * dt)
}
