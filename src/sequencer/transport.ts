import { type Clock, type Timers, realTimers } from '@gfargo/tsoundkit/stream'
import { STEPS_PER_BEAT } from './pattern.js'

export type TransportOptions = {
  clock: Clock
  /**
  Called for every step shortly before it is due, with the time it should
  sound. Schedule audio for exactly that time.
  */
  onStep: (index: number, time: number) => void
  timers?: Timers
  tempo?: number
  swing?: number
  /**
  How far ahead steps are scheduled, in seconds.
  */
  lookahead?: number
  /**
  How often the scheduler wakes up, in milliseconds.
  */
  interval?: number
  /**
  Steps in a bar. Defaults to four beats.
  */
  stepsPerBar?: number
  /**
  Asked before each bar after the first is handed out, with the time it is
  due (before swing); returns when it should start. Lets the bar lines
  follow another clock. The steps before it have already gone out, so
  nothing is skipped or played twice: a bar never starts before the step
  ahead of it has had a quarter of its length.
  */
  alignBar?: (time: number) => number
  /**
  Which step of its pattern a transport step plays, asked just before it is
  handed out. Swing delays the odd ones, so a pattern of odd length starts
  each time round on the beat. Defaults to the transport step itself.
  */
  stepOf?: (index: number) => number
  /**
  Told when steps are skipped after a stall, with the first one skipped and
  how many, so whatever counts steps can keep up with the grid.
  */
  onSkip?: (from: number, count: number) => void
}

export const MIN_TEMPO = 30
export const MAX_TEMPO = 300

export const clampTempo = (bpm: number): number =>
  Number.isFinite(bpm)
    ? Math.round(Math.max(MIN_TEMPO, Math.min(MAX_TEMPO, bpm)) * 10) / 10
    : 100

export const clampSwing = (swing: number): number =>
  Number.isFinite(swing) ? Math.round(Math.max(50, Math.min(75, swing))) : 50

/**
How far behind the clock the next step may fall before missed steps are
skipped rather than played late, in seconds.
*/
const MAX_CATCH_UP = 0.25

/**
A look-ahead step clock. A timer wakes up every few milliseconds and hands
out every step due within the next `lookahead` seconds, each with its exact
time, so the audio output can place it precisely even if the timer itself
is late.
*/
export class Transport {
  tempo: number
  /**
  50 is straight time; 66 is a triplet shuffle; 75 is the most.
  */
  swing: number
  private readonly options: Required<
    Omit<TransportOptions, 'tempo' | 'swing' | 'alignBar' | 'onSkip'>
  > &
    Pick<TransportOptions, 'alignBar' | 'onSkip'>

  private playing = false
  private nextIndex = 0
  /**
  Time of the next step before swing.
  */
  private nextTime = 0
  private interval: unknown
  // The last step handed out, with swing, and the bar last lined up.
  private lastTime = -Infinity
  private alignedIndex = 0
  private readonly history = new Map<number, number>()

  constructor(options: TransportOptions) {
    this.options = {
      clock: options.clock,
      onStep: options.onStep,
      timers: options.timers ?? realTimers,
      lookahead: options.lookahead ?? 0.1,
      interval: options.interval ?? 20,
      stepsPerBar: options.stepsPerBar ?? STEPS_PER_BEAT * 4,
      alignBar: options.alignBar,
      stepOf: options.stepOf ?? ((index) => index),
      onSkip: options.onSkip,
    }
    this.tempo = clampTempo(options.tempo ?? 100)
    this.swing = clampSwing(options.swing ?? 50)
  }

  get isPlaying(): boolean {
    return this.playing
  }

  get stepDuration(): number {
    return 60 / this.tempo / STEPS_PER_BEAT
  }

  /**
  When the first step is due, while playing: where `start` or `realign` put
  it until it's handed out, then the time it went out with. Undefined once
  it's forgotten, or if a stall skipped it.
  */
  get firstStepTime(): number | undefined {
    if (!this.playing) {
      return undefined
    }

    return this.nextIndex === 0 ? this.nextTime : this.history.get(0)
  }

  /**
  How late a transport step is played for swing, in seconds.
  */
  swingOffset(index: number): number {
    return this.swingFor(this.options.stepOf(index))
  }

  /**
  How late a step of a pattern is played for swing, in seconds: odd steps,
  the off-beats, are late.
  */
  swingFor(step: number): number {
    return step % 2 === 1 ? ((this.swing / 100) * 2 - 1) * this.stepDuration : 0
  }

  start(at = this.options.clock() + 0.05): void {
    if (this.playing) {
      return
    }

    this.playing = true
    this.nextIndex = 0
    this.nextTime = at
    this.lastTime = -Infinity
    this.alignedIndex = 0
    this.history.clear()
    this.tick()
    this.interval = this.options.timers.repeat(() => {
      this.tick()
    }, this.options.interval)
  }

  stop(): void {
    if (!this.playing) {
      return
    }

    this.playing = false
    this.options.timers.clearRepeat(this.interval)
  }

  /**
  Schedule every step that falls inside the look-ahead window.
  */
  tick(): void {
    if (!this.playing) {
      return
    }

    const now = this.options.clock()
    const late = now - this.nextTime
    if (late > MAX_CATCH_UP) {
      // The timer stalled (a busy machine, a suspended process). Skip the
      // steps that are already past instead of playing them all at once.
      // An even number keeps swing on the off-beats.
      let skip = Math.ceil(late / this.stepDuration)
      skip += skip % 2
      this.options.onSkip?.(this.nextIndex, skip)
      this.nextIndex += skip
      this.nextTime += skip * this.stepDuration
      // Only the last 256 steps are kept, and the skipped ones never came.
      for (const index of this.history.keys()) {
        if (index < this.nextIndex - 256) {
          this.history.delete(index)
        }
      }
    }

    const horizon = now + this.options.lookahead
    while (this.nextTime < horizon) {
      const index = this.nextIndex
      const { alignBar, stepsPerBar } = this.options
      if (alignBar && index > this.alignedIndex && index % stepsPerBar === 0) {
        this.alignedIndex = index
        this.realign()
        // It may have moved past the window.
        continue
      }

      const time = this.nextTime + this.swingOffset(index)
      this.history.set(index, time)
      this.history.delete(index - 256)
      this.lastTime = time
      this.nextIndex++
      // Read the tempo per step, so a change applies from the next one.
      this.nextTime += this.stepDuration
      this.options.onStep(index, time)
    }
  }

  /**
  Line the next step up with `alignBar` now, as if its bar had started
  where `alignBar` says, such as after the tempo changed part way through a
  bar. It never moves before the step ahead of it, or into the past.
  */
  realign(): void {
    const { alignBar, stepsPerBar, clock } = this.options
    if (!alignBar || !this.playing) {
      return
    }

    const into = (this.nextIndex % stepsPerBar) * this.stepDuration
    const earliest = Math.max(clock(), this.lastTime + this.stepDuration / 4)
    this.nextTime = Math.max(earliest, alignBar(this.nextTime - into) + into)
  }

  /**
  The step nearest to `time`, among those scheduled recently and the next
  one to come. `scheduled` tells whether it has been handed out yet.
  */
  nearestStep(
    time: number
  ): { index: number; time: number; scheduled: boolean } | undefined {
    if (!this.playing) {
      return undefined
    }

    let best = {
      index: this.nextIndex,
      time: this.nextTime + this.swingOffset(this.nextIndex),
      scheduled: false,
    }
    for (const [index, stepTime] of this.history) {
      if (Math.abs(stepTime - time) < Math.abs(best.time - time)) {
        best = { index, time: stepTime, scheduled: true }
      }
    }

    return best
  }
}
