/**
 * 灵动岛频谱条的逐帧运动：每段自适应增益（安静段也能跳满）、快起慢落，
 * 拿不到真实频谱时用程序化的节拍脉冲代替固定循环。纯计算，便于测试。
 */
export const NOTCH_SPECTRUM_REST = 0.14

const ATTACK_MS = 24
const RELEASE_MS = 110
/**
 * 每段按近期「谷底→峰值」区间归一化：峰值瞬时跟上、每秒衰减到此比例；
 * 谷底瞬时跟下、每秒向当前值靠拢此比例。持续响亮的段落不会一直顶满。
 */
const PEAK_DECAY_PER_SEC = 0.7
const FLOOR_RISE_PER_SEC = 0.5
/** 区间至少这么宽，避免近乎静音时把噪声放大成满格。 */
const MIN_RANGE = 0.12
/** 模拟律动的拍长（约 128 BPM）。 */
const SIM_BEAT_MS = 470

export class NotchSpectrumMotion {
  readonly levels: Float32Array
  private readonly peaks: Float32Array
  private readonly floors: Float32Array
  private readonly targets: Float32Array
  private readonly seeds: number[]

  constructor(readonly count: number) {
    this.levels = new Float32Array(count).fill(NOTCH_SPECTRUM_REST)
    this.peaks = new Float32Array(count).fill(0.35)
    this.floors = new Float32Array(count).fill(0)
    this.targets = new Float32Array(count)
    this.seeds = Array.from({ length: count }, (_, i) => 1.7 + i * 0.83 + (i % 2) * 0.6)
  }

  /**
   * @param input 最新一帧真实频谱（0–1），null 表示改用模拟律动
   * @param dtMs 距上一帧的毫秒数
   * @param tMs 单调时间，用于模拟律动
   */
  step(input: readonly number[] | null, dtMs: number, playing: boolean, tMs: number): Float32Array {
    const n = this.count
    const dt = Math.max(0, Math.min(100, dtMs))
    if (!playing) {
      this.targets.fill(NOTCH_SPECTRUM_REST)
    } else if (input && input.length) {
      const decay = Math.pow(PEAK_DECAY_PER_SEC, dt / 1000)
      const rise = 1 - Math.pow(1 - FLOOR_RISE_PER_SEC, dt / 1000)
      for (let i = 0; i < n; i++) {
        const raw = Math.max(0, Math.min(1, input[Math.min(i, input.length - 1)] ?? 0))
        this.floors[i] = raw < this.floors[i] ? raw : this.floors[i] + (raw - this.floors[i]) * rise
        this.peaks[i] = Math.max(raw, this.floors[i] + MIN_RANGE, this.peaks[i] * decay)
        const norm = (raw - this.floors[i]) / (this.peaks[i] - this.floors[i])
        // 扩张曲线：拉开强弱对比，鼓点处冲高、间隙处明显回落。
        this.targets[i] = NOTCH_SPECTRUM_REST + (1 - NOTCH_SPECTRUM_REST) * Math.pow(Math.max(0, Math.min(1, norm)), 1.35)
      }
      // 相邻频段轻微互相牵引，条之间起伏更连贯。
      const copy = Array.from(this.targets)
      for (let i = 0; i < n; i++) {
        const left = copy[i - 1] ?? copy[i]
        const right = copy[i + 1] ?? copy[i]
        this.targets[i] = copy[i] * 0.72 + (left + right) * 0.14
      }
    } else {
      const beatPos = (tMs % SIM_BEAT_MS) / SIM_BEAT_MS
      const bar = Math.floor(tMs / SIM_BEAT_MS) % 4
      const kick = Math.exp(-beatPos * 5) * (bar === 0 ? 1 : 0.75)
      for (let i = 0; i < n; i++) {
        const bass = 1 - i / Math.max(1, n - 1)
        const wobble = 0.5 + 0.5 * Math.sin(tMs / 1000 * this.seeds[i] * Math.PI + i * 1.3)
        const shimmer = 0.5 + 0.5 * Math.sin(tMs / 1000 * (this.seeds[i] * 2.7) + i)
        const value = kick * (0.45 + 0.4 * bass) + wobble * 0.32 + shimmer * 0.18 * (1 - bass)
        this.targets[i] = NOTCH_SPECTRUM_REST + (1 - NOTCH_SPECTRUM_REST) * Math.min(1, value)
      }
    }
    const attack = 1 - Math.exp(-dt / ATTACK_MS)
    const release = 1 - Math.exp(-dt / RELEASE_MS)
    for (let i = 0; i < n; i++) {
      const diff = this.targets[i] - this.levels[i]
      this.levels[i] += diff * (diff > 0 ? attack : release)
    }
    return this.levels
  }

  /** 暂停后各条都回落到静止高度时，可以停掉逐帧循环。 */
  isResting(): boolean {
    for (let i = 0; i < this.count; i++) if (Math.abs(this.levels[i] - NOTCH_SPECTRUM_REST) > 0.004) return false
    return true
  }
}
