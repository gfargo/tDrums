import {
  calibrationClicks,
  measureLatency,
  type LatencyMeasurement,
} from '@gfargo/tsoundkit/calibrate'
import { clickSounds } from '@gfargo/tsoundkit/click'
import { realTimers, type Timers } from '@gfargo/tsoundkit/stream'
import type { AudioOutput } from './audio/output.js'
import { SYNTH_RATE } from './drums/synth.js'

export { MIN_CALIBRATION_TAPS } from '@gfargo/tsoundkit/calibrate'

/**
Clicks to find the beat, then clicks to tap along to: four bars at 90 BPM,
about eleven seconds.
*/
export const CALIBRATION_TEMPO = 90
export const LEAD_IN_CLICKS = 4
export const COUNTED_CLICKS = 12

export type CalibrationState = {
  /**
  `listen` during the lead-in, `tap` while taps count, `done` at the end.
  */
  readonly phase: 'ready' | 'listen' | 'tap' | 'done'
  /**
  Clicks heard so far, lead-in included.
  */
  readonly clicks: number
  readonly taps: number
  readonly result: LatencyMeasurement | undefined
  /**
  What saving a measured latency said: where it went, or why it couldn't.
  */
  readonly saved: string | undefined
}

export type CalibrationOptions = {
  readonly output: AudioOutput
  readonly timers?: Timers
  /**
  Keep a measured latency, in seconds. Returns what to say about it.
  */
  readonly save?: (latency: number) => string
}

/**
Plays a click, takes the player's taps along to it, and works out how late
the output plays. Kept out of React so tests can drive it with a fake clock.
*/
export class Calibration {
  readonly total = LEAD_IN_CLICKS + COUNTED_CLICKS
  private state: CalibrationState = {
    phase: 'ready',
    clicks: 0,
    taps: 0,
    result: undefined,
    saved: undefined,
  }

  private readonly listeners = new Set<() => void>()
  private readonly output: AudioOutput
  private readonly timers: Timers
  private readonly save: ((latency: number) => string) | undefined
  private times: number[] = []
  private counted: number[] = []
  private taps: number[] = []
  private ticker: unknown
  private end = 0

  constructor({ output, timers = realTimers, save }: CalibrationOptions) {
    this.output = output
    this.timers = timers
    this.save = save
    const clicks = clickSounds(SYNTH_RATE)
    output.load('click-high', clicks.high)
    output.load('click-low', clicks.low)
  }

  getState = (): CalibrationState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
  Schedule the clicks and start listening for taps. Starting again throws
  away the last try.
  */
  start(): void {
    this.stop()
    const start = this.output.now() + 0.5
    const { all, counted } = calibrationClicks(start, {
      tempo: CALIBRATION_TEMPO,
      leadIn: LEAD_IN_CLICKS,
      beats: COUNTED_CLICKS,
    })
    this.times = all
    this.counted = counted
    this.taps = []
    for (const [index, time] of all.entries()) {
      this.output.play(index % 4 === 0 ? 'click-high' : 'click-low', time)
    }

    // Taps for the last click can come a little after it.
    this.end = all.at(-1)! + 60 / CALIBRATION_TEMPO
    this.set({
      phase: 'listen',
      clicks: 0,
      taps: 0,
      result: undefined,
      saved: undefined,
    })
    this.ticker = this.timers.repeat(() => {
      this.tick()
    }, 20)
  }

  /**
  A tap on the beat. Counts only while the clicks to tap along to play.
  */
  tap(): void {
    if (this.state.phase !== 'listen' && this.state.phase !== 'tap') {
      return
    }

    const now = this.output.now()
    this.taps.push(now)
    // Taps from a quarter beat before the first counted click count.
    if (now < this.counted[0]! - 15 / CALIBRATION_TEMPO) {
      return
    }

    this.set({ taps: this.state.taps + 1 })
  }

  stop(): void {
    if (this.ticker === undefined) {
      return
    }

    this.timers.clearRepeat(this.ticker)
    this.ticker = undefined
  }

  private tick(): void {
    // The clicks were scheduled well ahead, so each is heard `heardDelay`
    // after its time.
    const now = this.output.now() - this.output.heardDelay
    if (now >= this.end) {
      this.stop()
      const result = playerDelay(
        measureLatency(this.counted, this.taps),
        this.output.mixDelay
      )
      this.set({
        phase: 'done',
        result,
        saved: result.ok ? this.save?.(result.latency) : undefined,
      })
      return
    }

    const clicks = this.times.filter((time) => time <= now).length
    const phase = clicks > LEAD_IN_CLICKS ? 'tap' : 'listen'
    if (clicks !== this.state.clicks || phase !== this.state.phase) {
      this.set({ clicks, phase })
    }
  }

  private set(change: Partial<CalibrationState>): void {
    this.state = { ...this.state, ...change }
    for (const listener of this.listeners) {
      listener()
    }
  }
}

/**
The player's own delay from a measured one: what the taps measured, less the
time the clicks spent inside tDrums, which the stream adds again on top of
the saved latency. Rounded to the millisecond.
*/
export const playerDelay = (
  measured: LatencyMeasurement,
  mixDelay: number
): LatencyMeasurement =>
  measured.ok
    ? {
        ...measured,
        latency:
          Math.round(Math.max(0, measured.latency - mixDelay) * 1000) / 1000,
      }
    : measured

/**
What to say about a finished measurement, in milliseconds.
*/
export const describeResult = (result: LatencyMeasurement): string =>
  result.ok
    ? `Measured ${Math.round(result.latency * 1000)} ms from ${result.taps} taps`
    : result.problem
