import type { UndoHistory } from '@gfargo/tsoundkit/undo'
import type { AudioOutput } from '../audio/output.js'
import type { Bank } from '../bank.js'
import type { BankHistory } from '../history.js'
import { PADS } from '../drums/pads.js'
import { hitsAt, padHit, ratchetOffsets } from '../hits.js'
import {
  getStep,
  rowStep,
  setStep,
  STEPS_PER_BEAT,
  type Level,
} from '../sequencer/pattern.js'
import type { Transport } from '../sequencer/transport.js'
import { STEPS_PER_BAR, type MachineCore, type RecordedHit } from './state.js'

// The count-in clicks this much louder than the metronome.
const COUNT_IN_LIFT = 1.2

export type Hit = ReturnType<typeof padHit>

export const playHit = (output: AudioOutput, hit: Hit, time: number): void => {
  output.play(PADS[hit.track]!.id, time, {
    gain: hit.gain,
    pan: hit.pan,
    chokeGroup: hit.chokeGroup,
  })
}

export type SchedulerHost = MachineCore & {
  readonly transport: Transport
  /**
  Pads held down, and how hard, for note repeat.
  */
  readonly held: ReadonlyMap<number, Level>
  /**
  Timers for what is heard later, cleared when play stops.
  */
  readonly pending: Set<unknown>
  readonly history: BankHistory
  readonly hits: UndoHistory<RecordedHit>
  readonly random: () => number
  readonly clickGain: number
  readonly songPlaying: () => boolean
  readonly flash: (tracks: number[], time: number) => void
}

/**
A hit played while nothing recorded, and the step it would have gone on.
*/
type HeardHit = {
  pattern: number
  track: number
  step: number
  level: Level
  time: number
}

/**
The most hits kept for a capture: more than anyone plays in one pattern.
*/
const MAX_HEARD = 512

/**
What plays on each step while the machine plays: the count-in, the pattern
or the song, note repeat and the metronome, and the hits recorded into it.
*/
export class Scheduler {
  private position = 0
  private schedulingPattern = 0
  // Where in the song the pattern being scheduled is; -1 before the first.
  private songIndex = 0
  // Until the first step of the pattern after any count-in is scheduled.
  private firstStep = true
  private takeStarted = false
  // Hits played while nothing recorded, oldest first.
  private heardHits: HeardHit[] = []
  // Transport steps of clicks before the pattern, for this run.
  private countInSteps = 0
  // The transport step a recording take was first heard on.
  private takeStart: number | undefined
  private readonly skipOnce = new Set<string>()
  private readonly stepPatterns = new Map<
    number,
    { pattern: number; step: number }
  >()

  constructor(private readonly host: SchedulerHost) {}

  /**
  The pattern being scheduled.
  */
  get pattern(): number {
    return this.schedulingPattern
  }

  private get bank(): Bank {
    return this.host.getState().bank
  }

  /**
  Get ready to play from the top, with `countInSteps` of clicks first, from
  `pattern` or the song's first. Returns the pattern it starts with.
  */
  begin(countInSteps: number, pattern: number): number {
    this.position = 0
    this.takeStarted = false
    this.takeStart = undefined
    this.countInSteps = countInSteps
    this.schedulingPattern = pattern
    this.firstStep = true
    // The song always plays from the top.
    if (this.host.songPlaying()) {
      this.songIndex = 0
      this.schedulingPattern = this.bank.song[0]!
    }

    this.stepPatterns.clear()
    this.skipOnce.clear()
    return this.schedulingPattern
  }

  /**
  Play stopped. The next hits recorded start a new take with its own undo
  step.
  */
  stopped(): void {
    this.heardHits = []
    this.takeStarted = false
    this.takeStart = undefined
    this.countInSteps = 0
  }

  /**
  Recording was turned on or off: the next hits start a new take.
  */
  newTake(): void {
    this.takeStarted = false
    this.takeStart = undefined
  }

  /**
  Hits recorded after this start a new take, with its own undo step.
  */
  endTake(): void {
    this.takeStarted = false
  }

  /**
  The song starts from the top when the pattern playing ends.
  */
  songNext(): void {
    this.songIndex = -1
  }

  /**
  The step a transport step plays: a count-in step, or the pattern's next.
  */
  stepOf(index: number): number {
    return index < this.countInSteps ? index : this.upcomingStep()
  }

  scheduleStep(index: number, time: number): void {
    if (index < this.countInSteps) {
      this.scheduleCountIn(index, time)
      return
    }

    const { output, timers, transport, held } = this.host
    const { pattern: patternIndex, step } = this.advance(index)
    const songPosition =
      this.host.songPlaying() && this.songIndex >= 0
        ? this.songIndex
        : undefined

    // Note repeat: held pads roll on every step, and record if recording.
    const rolls: number[] = []
    if (this.host.getState().noteRepeat) {
      for (const [track, level] of held) {
        if (this.host.getState().recording) {
          this.writeRecorded(patternIndex, track, step, level)
        } else {
          this.remember({ pattern: patternIndex, track, step, level, time })
        }

        rolls.push(track)
      }
    }

    const hits = hitsAt(this.bank, patternIndex, step, this.host.random).filter(
      (hit) => !this.skipOnce.has(skipKey(patternIndex, hit.track, step))
    )
    // Skips only ever wait on the step just scheduled. One that step didn't
    // play (muted, or its chance missed) mustn't swallow a later loop's hit.
    this.skipOnce.clear()
    for (const track of rolls) {
      if (hits.every((hit) => hit.track !== track)) {
        hits.push(padHit(this.bank, track, held.get(track) ?? 2))
      }
    }

    // Ratchets spread their hits over the step as it's played, swing and all.
    const span =
      transport.stepDuration +
      transport.swingFor(this.position) -
      transport.swingFor(step)
    for (const hit of hits) {
      for (const offset of ratchetOffsets(hit)) {
        if (!this.host.getState().muted) {
          playHit(output, hit, time + offset * span)
        }
      }
    }

    if (this.host.getState().metronome && step % STEPS_PER_BEAT === 0) {
      output.play(step === 0 ? 'click-high' : 'click-low', time, {
        gain: this.host.clickGain,
      })
    }

    // Move the playhead and light the pads when the step is actually heard.
    const delay = (output.heardAt(time) - output.now()) * 1000
    const handle = timers.set(
      () => {
        this.host.pending.delete(handle)
        const state = this.host.getState()
        if (!state.playing) {
          return
        }

        let takeBar: number | undefined
        if (state.recording) {
          this.takeStart ??= index
          takeBar = Math.floor((index - this.takeStart) / STEPS_PER_BAR) + 1
        }

        // Steps already on their way keep no mark the song has lost.
        const place =
          songPosition !== undefined &&
          this.bank.song[songPosition] === patternIndex
            ? songPosition
            : undefined
        this.host.set({
          step,
          playingPattern: patternIndex,
          countingIn: undefined,
          takeBar,
          songPosition: place,
          // The song shows each pattern as it's heard.
          ...(place !== undefined &&
            this.bank.current !== patternIndex && {
              bank: { ...this.bank, current: patternIndex },
            }),
        })
      },
      Math.max(0, delay)
    )
    this.host.pending.add(handle)
    if (hits.length > 0) {
      this.host.flash(
        hits.map((hit) => hit.track),
        time
      )
    }
  }

  recordHit(track: number, level: Level, now: number): void {
    const target = this.placeOfHit(now)
    if (target === undefined) {
      return
    }

    const { pattern, step, upcoming } = target
    if (upcoming) {
      // It's heard now, so it must not play a second time on the step.
      this.skipOnce.add(skipKey(pattern, track, step))
    }

    this.writeRecorded(pattern, track, step, level)
  }

  /**
  Remember a hit played while nothing records, in case it's captured.
  */
  hearHit(track: number, level: Level, now: number): void {
    const target = this.placeOfHit(now)
    if (target !== undefined) {
      this.remember({ ...target, track, level, time: now })
    }
  }

  /**
  Write the hits played over the pattern into it, as if recording had been
  on: those of the last time round. They're one take to undo. Returns how
  many there were.
  */
  captureHits(): number {
    const last = this.heardHits.at(-1)
    if (last === undefined) {
      return 0
    }

    const { length } = this.bank.patterns[last.pattern]!
    const from = last.time - length * this.host.transport.stepDuration
    const hits = this.heardHits.filter((hit) => hit.time > from)
    this.heardHits = []
    this.newTake()
    for (const { pattern, track, step, level } of hits) {
      this.writeRecorded(pattern, track, step, level)
    }

    this.newTake()
    return hits.length
  }

  private remember(hit: HeardHit): void {
    this.heardHits.push(hit)
    if (this.heardHits.length > MAX_HEARD) {
      this.heardHits.shift()
    }
  }

  /**
  The step a hit played now belongs on: the nearest to what was heard.
  `upcoming` when it's still to come. Undefined during the count-in.
  */
  private placeOfHit(
    now: number
  ): { pattern: number; step: number; upcoming: boolean } | undefined {
    const { output, transport } = this.host
    // The player heard each step `heardDelay` after its time, and played
    // along with what they heard.
    const heard = now - output.heardDelay
    const nearest = transport.nearestStep(heard)
    if (
      !nearest ||
      nearest.index < this.countInSteps ||
      // Waiting for the first bar of a synced start.
      Math.abs(nearest.time - heard) > transport.stepDuration
    ) {
      return undefined
    }

    if (nearest.scheduled) {
      const target = this.stepPatterns.get(nearest.index)
      return target && { ...target, upcoming: false }
    }

    // The next step hasn't been scheduled yet: it's this pattern's next
    // position.
    return {
      pattern: this.nextPattern(),
      step: this.upcomingStep(),
      upcoming: true,
    }
  }

  /**
  Steps the transport skipped after a stall still pass, unheard, so the
  pattern stays on the grid.
  */
  skipSteps(from: number, count: number): void {
    for (let index = from; index < from + count; index++) {
      if (index >= this.countInSteps) {
        this.advance(index)
      }
    }
  }

  /**
  After the song changes while it plays: if the pattern heard is no longer
  at its place in the song, it plays out unmarked and the song goes on from
  the top.
  */
  keepSongPlace(): void {
    if (
      this.songIndex < 0 ||
      this.bank.song[this.songIndex] === this.schedulingPattern
    ) {
      return
    }

    this.songIndex = -1
    if (this.host.getState().songPosition !== undefined) {
      this.host.set({ songPosition: undefined })
    }
  }

  private scheduleCountIn(index: number, time: number): void {
    if (index % STEPS_PER_BEAT !== 0) {
      return
    }

    const { output, timers } = this.host
    output.play(
      index % STEPS_PER_BAR === 0 ? 'click-high' : 'click-low',
      time,
      { gain: Math.min(1, this.host.clickGain * COUNT_IN_LIFT) }
    )
    const beatsLeft = (this.countInSteps - index) / STEPS_PER_BEAT
    const delay = (output.heardAt(time) - output.now()) * 1000
    const handle = timers.set(
      () => {
        this.host.pending.delete(handle)
        if (this.host.getState().playing) {
          this.host.set({ countingIn: beatsLeft })
        }
      },
      Math.max(0, delay)
    )
    this.host.pending.add(handle)
  }

  /**
  The step the next one scheduled plays. A pattern made shorter while it
  plays keeps its place in the bar rather than going back to its start.
  */
  private upcomingStep(): number {
    return this.position % this.bank.patterns[this.schedulingPattern]!.length
  }

  /**
  Move the pattern on by one transport step, starting the next pattern
  at the end of one, and say which pattern and step it was.
  */
  private advance(index: number): { pattern: number; step: number } {
    this.position = this.upcomingStep()
    if (this.position === 0) {
      this.startPattern()
    }

    this.firstStep = false
    const { length } = this.bank.patterns[this.schedulingPattern]!
    const step = this.position
    const pattern = this.schedulingPattern
    this.stepPatterns.set(index, { pattern, step })
    this.stepPatterns.delete(index - 256)
    this.position = (step + 1) % length
    return { pattern, step }
  }

  /**
  A pattern starts: the one waiting, or the song's next.
  */
  private startPattern(): void {
    const { queued } = this.host.getState()
    if (queued !== undefined) {
      this.schedulingPattern = queued
      this.host.set({ queued: undefined })
    } else if (!this.firstStep && this.host.songPlaying()) {
      const { song } = this.bank
      this.songIndex = (this.songIndex + 1) % song.length
      this.schedulingPattern = song[this.songIndex]!
    }
  }

  /**
  The pattern the next step to be scheduled comes from.
  */
  private nextPattern(): number {
    if (this.upcomingStep() !== 0 || this.firstStep) {
      return this.schedulingPattern
    }

    const { queued } = this.host.getState()
    if (queued !== undefined) {
      return queued
    }

    if (this.host.songPlaying()) {
      const { song } = this.bank
      return song[(this.songIndex + 1) % song.length]!
    }

    return this.schedulingPattern
  }

  private writeRecorded(
    patternIndex: number,
    track: number,
    at: number,
    level: Level
  ): void {
    const pattern = this.bank.patterns[patternIndex]!
    // A hit past a short row's end lands on the step the row plays there.
    const step = rowStep(pattern, track, at)
    if (getStep(pattern, track, step) >= level) {
      return
    }

    if (!this.takeStarted) {
      // One undo step per recording take.
      this.takeStarted = true
      this.host.history.push(this.bank, { label: 'the recorded hits' })
    }

    const previous = getStep(pattern, track, step)
    const patterns = this.bank.patterns.with(
      patternIndex,
      setStep(pattern, track, step, level)
    )
    this.host.hits.add({ pattern: patternIndex, track, step, level, previous })
    this.host.updateBank({ ...this.bank, patterns }, false)
  }
}

const skipKey = (pattern: number, track: number, step: number) =>
  `${pattern}:${track}:${step}`
