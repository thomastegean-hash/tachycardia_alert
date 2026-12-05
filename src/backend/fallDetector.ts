/**
 * Accelerometer + Gyroscope fall/fainting detector with tunable sensitivity (1-10).
 * Designed to detect sudden collapse during or shortly after a tachycardia episode.
 */

export interface ImuSample {
  ax: number // m/s^2 (including gravity)
  ay: number
  az: number
  gx?: number // deg/s
  gy?: number
  gz?: number
  timestamp?: number
}

export class FallDetector {
  private sensitivity = 5 // 1 (least sensitive) .. 10 (most sensitive)
  private lastFreeFallAt = 0
  private lastFallDetectedAt = 0
  private readonly cooldownMs = 5000

  public setSensitivity(level: number): void {
    this.sensitivity = Math.max(1, Math.min(10, Math.round(level)))
  }

  public getSensitivity(): number {
    return this.sensitivity
  }

  /** Returns current thresholds for UI display/debugging. */
  public getThresholds(): { impactG: number; gyroDegPerSec: number } {
    const impactG = Number((2.8 - (this.sensitivity - 1) * 0.16).toFixed(2))
    const gyroDegPerSec = Math.round(220 - (this.sensitivity - 1) * 14)
    return { impactG, gyroDegPerSec }
  }

  /**
   * Evaluates a single IMU sample and returns true if a fall/collapse signature is detected.
   */
  public processImu(sample: ImuSample): boolean {
    const now = sample.timestamp ?? Date.now()
    if (now - this.lastFallDetectedAt < this.cooldownMs) {
      return false
    }

    const accelMagG = Math.hypot(sample.ax, sample.ay, sample.az) / 9.81
    const gyroMag = Math.hypot(sample.gx ?? 0, sample.gy ?? 0, sample.gz ?? 0)
    const { impactG, gyroDegPerSec } = this.getThresholds()

    // Track brief free-fall phase (< 0.55g) preceding impact
    if (accelMagG < 0.55) {
      this.lastFreeFallAt = now
    }

    const hadRecentFreeFall = now - this.lastFreeFallAt <= 900
    const strongImpact = accelMagG >= impactG
    const rapidRotation = gyroMag >= gyroDegPerSec

    // Fall detected if: (impact + rotation) OR (free-fall followed by impact)
    if ((strongImpact && rapidRotation) || (hadRecentFreeFall && accelMagG >= impactG * 0.85)) {
      this.lastFallDetectedAt = now
      return true
    }

    return false
  }
}
