import path from 'node:path'
import { clickSounds, countInLength } from '@gfargo/tsoundkit/click'
import { realTimers, type Timers } from '@gfargo/tsoundkit/stream'
import { MessageBoard, type ShownMessage } from '@gfargo/tsoundkit/messages'
import { beatsUntil, syncWords, type BarWait } from '@gfargo/tsoundkit/sync'
import { TapTempo } from '@gfargo/tsoundkit/tempo'
import {
  clearedMessage,
  unclearedMessage,
  UndoHistory,
} from '@gfargo/tsoundkit/undo'
import type { AudioOutput } from './audio/output.js'
import { PATTERN_SLOTS, SONG_LENGTH, type Bank } from './bank.js'
import { BankHistory, type ChangeInfo } from './history.js'
import { findKit, KITS } from './drums/kits.js'
import { PADS, type PadId } from './drums/pads.js'
import {
  loadPadSample,
  sampleProblemText,
  type PadSampleProblem,
} from './drums/pad-samples.js'
import { inlineKitLoader, type KitLoader } from './drums/kit-loader.js'
import { padsWithSet, setLoadedText } from './drums/slice-sets.js'
import {
  cachedKitSounds,
  kitSounds,
  shapeSound,
  TunedSounds,
  type PadSettings,
  type SoundSet,
} from './drums/sounds.js'
import { SYNTH_RATE } from './drums/synth.js'
import { hitsAt, padHit, ratchetOffsets } from './hits.js'
import {
  clearPattern,
  clearTrack,
  cycleChance,
  cycleRatchet,
  cycleStep,
  extendPattern,
  fillEuclidean,
  getChance,
  getRatchet,
  getRow,
  getStep,
  hitCount,
  LENGTHS,
  levelGain,
  pasteTrack,
  rowLength,
  rowStep,
  setRowLength,
  setStep,
  shiftTrack,
  STEPS_PER_BEAT,
  toggleStep,
  type Level,
  type Row,
  type Pattern,
} from './sequencer/pattern.js'
import {
  clampSwing,
  clampTempo,
  MAX_TEMPO,
  MIN_TEMPO,
  Transport,
} from './sequencer/transport.js'
import { alignBar, SYNC_APP, syncedStart, type BeatLink } from './sync.js'

/**
The sound and choke group a sample set's preview plays under, so each one
cuts off the one before.
*/
const SET_PREVIEW = 'set-preview'

/**
How loud the metronome clicks unless the clickVolume setting says.
*/
export const DEFAULT_CLICK_VOLUME = 0.5

// The count-in clicks this much louder than the metronome.
const COUNT_IN_LIFT = 1.2

const clampClickVolume = (volume: number | undefined): number =>
  volume !== undefined && Number.isFinite(volume)
    ? Math.max(0, Math.min(1, volume))
    : DEFAULT_CLICK_VOLUME

/**
How long a pad stays lit after a hit unless the flash setting says.
*/
export const DEFAULT_FLASH_SECONDS = 0.09
export const MIN_FLASH_SECONDS = 0.02
export const MAX_FLASH_SECONDS = 0.5

const clampFlashSeconds = (seconds: number | undefined): number =>
  seconds !== undefined && Number.isFinite(seconds)
    ? Math.max(MIN_FLASH_SECONDS, Math.min(MAX_FLASH_SECONDS, seconds))
    : DEFAULT_FLASH_SECONDS

export type MachineState = {
  readonly bank: Bank
  readonly playing: boolean
  readonly recording: boolean
  readonly metronome: boolean
  readonly noteRepeat: boolean
  /**
  Bars of clicks before recording starts, when play starts with REC armed
  (0 for none).
  */
  readonly countIn: number
  /**
  Beats left in the count-in being heard, or undefined when not counting.
  */
  readonly countingIn: number | undefined
  /**
  The bar of the take being recorded, counting from 1, or undefined when
  nothing is being recorded.
  */
  readonly takeBar: number | undefined
  /**
  While a synced start waits for the other apps' next bar with nothing
  heard yet: when the first sound (a count-in click or the first step) is
  heard and when this was worked out, on the link's clock, at the grid's
  tempo. Worked out again each beat, so the screen counts the beats down.
  Undefined otherwise, and always without a link.
  */
  readonly barWait: BarWait | undefined
  /**
  The step being heard right now, or undefined when stopped.
  */
  readonly step: number | undefined
  /**
  The pattern being heard (it can lag `bank.current` by up to a bar).
  */
  readonly playingPattern: number
  /**
  A pattern waiting to start at the end of the current loop.
  */
  readonly queued: number | undefined
  /**
  Whether play goes through the song instead of looping one pattern.
  */
  readonly songMode: boolean
  /**
  Where in the song the pattern being heard is, from 0, while the song
  plays.
  */
  readonly songPosition: number | undefined
  /**
  Tracks sounding right now, for lighting pads.
  */
  readonly active: ReadonlySet<number>
  readonly kitName: string
  /**
  Pads whose own sample couldn't be loaded, so they play the kit's sound.
  */
  readonly missingSamples: ReadonlySet<PadId>
  readonly canUndo: boolean
  readonly canRedo: boolean
  /**
  The message line's text: a notice, such as where an export went, which
  fades, or a problem, which stays until Esc or until it comes right.
  */
  readonly message: string | undefined
  /**
  The message as tSoundKit's message line draws it, with its kind.
  */
  readonly shownMessage: ShownMessage | undefined
  /**
  The last save of the patterns failed, and none has worked since.
  */
  readonly notSaved: boolean
  /**
  The player sound goes to now, when it has changed since start-up
  ("stopped" when there's none left).
  */
  readonly outputName: string | undefined
  /**
  How the link to the other apps stands (`--sync`), or undefined without one.
  */
  readonly sync: readonly string[] | undefined
}

export type MachineOptions = {
  output: AudioOutput
  bank: Bank
  timers?: Timers
  /**
  Sounds to use instead of the bank's kit (from `--samples`).
  */
  samples?: SoundSet
  /**
  Whether `samples` came from the settings file rather than `--samples`, to
  say where to turn them off.
  */
  samplesFromSettings?: boolean
  onBankChange?: (bank: Bank) => void
  /**
  Where kits other than the first come from. Defaults to synthesizing on the
  spot; the app passes a worker-thread loader so playback never stalls.
  */
  kitLoader?: KitLoader
  /**
  Seconds to look ahead when scheduling steps.
  */
  lookahead?: number
  /**
  Bars to count in before recording, 0 to 2. Defaults to 1.
  */
  countIn?: number
  /**
  Seconds a pad stays lit after a hit, 0.02 to 0.5. Defaults to 0.09.
  */
  flashSeconds?: number
  /**
  How loud the metronome clicks, from 0 to 1. The count-in plays a little
  louder, so the take's start stands out. Defaults to 0.5.
  */
  clickVolume?: number
  /**
  How many recorded hits Backspace (or Shift+U) can take back, one at a time (`--undo`).
  Defaults to 50; 0 turns hit-by-hit undo off.
  */
  undoHits?: number
  /**
  The link to tPiano, tBand and tBass (`--sync`): play on its beat and share
  the tempo.
  */
  sync?: BeatLink
  /**
  Numbers from 0 to 1 that decide whether a step with a chance plays.
  Defaults to Math.random.
  */
  random?: () => number
  /**
  Runs a function once the work in hand is done. Changes made before it runs
  reach the screen together, so the timers that fire for one step (the
  playhead, the pads lighting, each pad going dark) draw it once. Defaults
  to setImmediate.
  */
  later?: (callback: () => void) => void
}

/**
A hit written by recording, and what the step held before it.
*/
type RecordedHit = {
  pattern: number
  track: number
  step: number
  level: Level
  previous: Level
}

/**
What Backspace did: took back a recorded hit, brought back what a clear
just cleared (saying so itself), or nothing.
*/
export type HitUndo =
  | { result: 'undone'; track: number }
  | { result: 'nothing' | 'off' | 'uncleared' }

/**
What Ctrl+Y did: brought back a hit, cleared again what Backspace brought
back (saying so itself), or nothing.
*/
export type HitRedo =
  | { result: 'brought'; track: number }
  | { result: 'nothing' | 'off' | 'cleared' }

export const COUNT_IN_BARS = [0, 1, 2] as const
const BEATS_PER_BAR = 4
const STEPS_PER_BAR = STEPS_PER_BEAT * BEATS_PER_BAR

/**
A song as the screen numbers its patterns: `1 1 2 3`.
*/
export const songText = (song: readonly number[]): string =>
  song.map((slot) => slot + 1).join(' ')

export const SWING_STEPS = [50, 54, 58, 62, 66, 70] as const
/**
Seconds to get ready before a synced start, on top of the output latency.
*/
const SYNC_READY = 0.1
const UNDO_LIMIT = 100

/**
The drum machine without a screen: pads, sequencer, recording, tempo, kits
and undo. The Ink app drives it and draws its state; tests drive it directly.
*/
export class DrumMachine {
  private state: MachineState
  private readonly listeners = new Set<() => void>()
  private readonly output: AudioOutput
  private readonly timers: Timers
  private readonly transport: Transport
  private readonly link: BeatLink | undefined
  private readonly unlink: (() => void) | undefined
  private readonly samples: SoundSet | undefined
  private readonly samplesFromSettings: boolean
  private readonly kitLoader: KitLoader
  private sounds: SoundSet
  // Each pad's own sample, while the bank asks for it.
  private readonly padSamples = new Map<
    PadId,
    { file: string; sound: Float32Array }
  >()

  private readonly sampleProblems = new Map<PadId, PadSampleProblem>()
  private readonly onBankChange: (bank: Bank) => void
  private readonly history = new BankHistory(UNDO_LIMIT)
  private readonly hits: UndoHistory<RecordedHit>
  private readonly flashTimers = new Map<number, unknown>()
  private readonly flashMs: number
  private readonly pendingTimers = new Set<unknown>()
  private readonly held = new Map<number, Level>()
  private readonly tuned = new TunedSounds()
  private readonly tuningTimers = new Set<unknown>()
  private readonly skipOnce = new Set<string>()
  private readonly stepPatterns = new Map<
    number,
    { pattern: number; step: number }
  >()

  private position = 0
  private schedulingPattern = 0
  // Where in the song the pattern being scheduled is; -1 before the first.
  private songIndex = 0
  // Until the first step of the pattern after any count-in is scheduled.
  private firstStep = true
  private takeStarted = false
  // Transport steps of clicks before the pattern, for this run.
  private countInSteps = 0
  // The transport step a recording take was first heard on.
  private takeStart: number | undefined
  // What the count-in key turns back on.
  private readonly countInWhenOn: number
  private readonly taps = new TapTempo({ min: MIN_TEMPO, max: MAX_TEMPO })
  private messageTimer: unknown
  /**
  What the message line says: notices, which fade, and problems, which stay
  until Esc or until they come right, and are listed in the help.
  */
  readonly messages: MessageBoard
  private readonly random: () => number
  private readonly later: (callback: () => void) => void
  // Whether listeners are waiting to hear of a change.
  private notifyPending = false
  // The row Shift+P copied, for P to paste. Not saved.
  private copiedRow: { track: number; row: Row } | undefined
  private disposed = false
  // How loud the metronome clicks; the count-in is a little louder.
  private readonly clickGain: number
  // Wakes when the beats left before a synced start is heard change.
  private waitTimer: unknown

  constructor(options: MachineOptions) {
    this.output = options.output
    this.timers = options.timers ?? realTimers
    this.samples = options.samples
    this.samplesFromSettings = options.samplesFromSettings ?? false
    this.kitLoader = options.kitLoader ?? inlineKitLoader
    this.onBankChange = options.onBankChange ?? (() => undefined)
    this.random = options.random ?? Math.random
    this.later = options.later ?? setImmediate
    const countIn = clampCountIn(options.countIn ?? 1)
    this.clickGain = clampClickVolume(options.clickVolume)
    this.flashMs = clampFlashSeconds(options.flashSeconds) * 1000
    this.hits = new UndoHistory(options.undoHits)
    this.messages = new MessageBoard({ now: () => this.output.now() * 1000 })
    this.messages.subscribe(() => {
      this.showBoard()
    })
    this.countInWhenOn = countIn > 0 ? countIn : 1
    const { bank } = options
    const kit = findKit(bank.kit) ?? KITS[0]!
    this.sounds = this.samples ?? kitSounds(kit)
    const kitName = this.sounds.name
    this.state = {
      bank: { ...bank, kit: kit.name },
      playing: false,
      recording: false,
      metronome: false,
      noteRepeat: false,
      countIn,
      countingIn: undefined,
      takeBar: undefined,
      barWait: undefined,
      step: undefined,
      playingPattern: bank.current,
      queued: undefined,
      songMode: false,
      songPosition: undefined,
      active: new Set(),
      kitName,
      missingSamples: new Set(),
      canUndo: false,
      canRedo: false,
      message: undefined,
      shownMessage: undefined,
      notSaved: false,
      outputName: undefined,
      sync: options.sync
        ? syncWords(options.sync, { self: SYNC_APP })
        : undefined,
    }
    this.link = options.sync
    this.transport = new Transport({
      clock: () => this.output.now(),
      timers: this.timers,
      tempo: bank.tempo,
      swing: bank.swing,
      lookahead: options.lookahead,
      onStep: (index, time) => {
        this.scheduleStep(index, time)
      },
      stepOf: (index) =>
        index < this.countInSteps ? index : this.upcomingStep(),
      onSkip: (from, count) => {
        this.skipSteps(from, count)
      },
      alignBar: this.link ? (time) => this.alignToGrid(time) : undefined,
    })
    if (this.link) {
      this.followGrid()
    }

    this.unlink = this.link?.onChange(() => {
      this.followGrid()
    })

    const clicks = clickSounds(SYNTH_RATE)
    this.output.load('click-high', clicks.high)
    this.output.load('click-low', clicks.low)
    this.loadSounds()
    this.sampleNotice =
      this.sampleProblems.size > 0
        ? sampleProblemText(this.sampleProblems.values())
        : undefined
  }

  /**
  Which pads' own samples couldn't be loaded at start, for the start-up
  notice.
  */
  readonly sampleNotice: string | undefined

  getState = (): MachineState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  get bank(): Bank {
    return this.state.bank
  }

  get currentPattern(): Pattern {
    return this.bank.patterns[this.bank.current]!
  }

  /**
  Whether the song is what plays: song mode is on and the song has
  patterns.
  */
  get songPlaying(): boolean {
    return this.state.songMode && this.bank.song.length > 0
  }

  get outputLatency(): number {
    return this.output.latency
  }

  // Pads -------------------------------------------------------------------

  /**
  A pad was struck. Plays it now, records it if recording, and starts a
  roll if note repeat is on.
  */
  padDown(track: number, accent = false): void {
    if (PADS[track] === undefined) {
      return
    }

    const level: Level = accent ? 3 : 2
    this.held.set(track, level)
    const now = this.output.now()
    this.playHit(padHit(this.bank, track, level), now)
    this.flash([track], now)
    if (this.state.recording && this.state.playing) {
      this.recordHit(track, level, now)
    }
  }

  padUp(track: number): void {
    this.held.delete(track)
  }

  releaseAllPads(): void {
    this.held.clear()
  }

  /**
  Audition a pad without recording it.
  */
  preview(track: number, level: Level = 2): void {
    const now = this.output.now()
    this.playHit(padHit(this.bank, track, level), now)
    this.flash([track], now)
  }

  /**
  Play a sound once at a pad's usual level, as the list of sample sets does
  when a set is picked. It cuts off the one played before, and stopPreview
  cuts it off.
  */
  previewSound(sound: Float32Array): void {
    this.output.load(SET_PREVIEW, sound)
    this.output.play(SET_PREVIEW, this.output.now(), {
      gain: levelGain(2),
      chokeGroup: SET_PREVIEW,
    })
  }

  stopPreview(): void {
    this.output.choke(SET_PREVIEW, this.output.now())
  }

  // Transport --------------------------------------------------------------

  play(): void {
    if (this.state.playing) {
      return
    }

    this.position = 0
    this.takeStarted = false
    this.takeStart = undefined
    // With REC armed, a bar of clicks first, so the take starts on the
    // downbeat.
    this.countInSteps = this.state.recording
      ? this.state.countIn * STEPS_PER_BAR
      : 0
    this.schedulingPattern = this.state.queued ?? this.bank.current
    this.firstStep = true
    // The song always plays from the top.
    if (this.songPlaying) {
      this.songIndex = 0
      this.schedulingPattern = this.bank.song[0]!
    }

    this.stepPatterns.clear()
    this.skipOnce.clear()
    this.set({
      playing: true,
      countingIn:
        this.countInSteps > 0 ? this.countInSteps / STEPS_PER_BEAT : undefined,
      takeBar: undefined,
      playingPattern: this.schedulingPattern,
      queued: undefined,
      songPosition: this.songPlaying ? 0 : undefined,
      bank: { ...this.bank, current: this.schedulingPattern },
    })
    // Past any lead a stream mixes ahead, so the first step isn't pushed
    // later than the rest.
    let at =
      this.output.now() + 0.03 + (this.output.latency - this.output.heardDelay)
    if (this.link) {
      // Wait for the other apps' next bar, so the pattern's first bar (after
      // any count-in) is heard on it.
      const leadIn = countInLength(
        this.countInSteps / STEPS_PER_BAR,
        this.transport.tempo,
        BEATS_PER_BAR
      )
      at =
        syncedStart(
          this.link.grid,
          this.link.now,
          leadIn,
          SYNC_READY + this.output.latency
        ) - this.gridShift()
    }

    this.transport.start(at)
    this.countWait()
  }

  stop(): void {
    if (!this.state.playing) {
      return
    }

    this.transport.stop()
    this.clearPending()
    this.timers.clear(this.waitTimer)
    // Hits already handed to the output for the next moment don't play.
    this.output.cancelScheduled()
    // The next hits recorded start a new take with its own undo step.
    this.takeStarted = false
    this.takeStart = undefined
    this.countInSteps = 0
    this.set({
      playing: false,
      step: undefined,
      queued: undefined,
      countingIn: undefined,
      takeBar: undefined,
      barWait: undefined,
      songPosition: undefined,
    })
  }

  togglePlay(): void {
    if (this.state.playing) {
      this.stop()
    } else {
      this.play()
    }
  }

  /**
  Silence everything that is ringing.
  */
  panic(): void {
    this.output.stopAll()
    this.held.clear()
  }

  toggleRecord(): void {
    const recording = !this.state.recording
    if (!recording && this.state.countingIn !== undefined) {
      // Called off during the count-in: nothing was going to play yet.
      this.set({ recording })
      this.stop()
      return
    }

    this.takeStarted = false
    this.takeStart = undefined
    this.set({ recording, takeBar: undefined })
    if (recording && !this.state.playing) {
      this.play()
    }
  }

  /**
  Turn the count-in on or off.
  */
  toggleCountIn(): void {
    const countIn = this.state.countIn > 0 ? 0 : this.countInWhenOn
    this.set({ countIn })
    this.showMessage(
      countIn > 0 ? `Count-in: ${plural(countIn, 'bar')}` : 'Count-in off'
    )
  }

  toggleMetronome(): void {
    const metronome = !this.state.metronome
    this.set({ metronome })
    this.showMessage(metronome ? 'Click on' : 'Click off')
  }

  toggleNoteRepeat(): void {
    const noteRepeat = !this.state.noteRepeat
    this.set({ noteRepeat })
    this.showMessage(
      noteRepeat ? 'Note repeat on: hold a pad to repeat it' : 'Note repeat off'
    )
  }

  setTempo(bpm: number): void {
    const tempo = clampTempo(bpm)
    this.transport.tempo = tempo
    this.updateBank({ ...this.bank, tempo }, false)
    // The other apps follow, and the link answers with the new grid.
    this.link?.setTempo(tempo)
  }

  nudgeTempo(delta: number): void {
    this.setTempo(Math.round(this.bank.tempo) + delta)
  }

  /**
  Set the tempo from the last few taps.
  */
  tapTempo(): void {
    const tempo = this.taps.tap(this.output.now())
    if (tempo === undefined) {
      this.showMessage('Tap again to set the tempo')
      return
    }

    this.setTempo(tempo)
  }

  setSwing(swing: number): void {
    const value = clampSwing(swing)
    this.transport.swing = value
    this.updateBank({ ...this.bank, swing: value }, false)
  }

  cycleSwing(): void {
    const index = SWING_STEPS.findIndex((swing) => swing > this.bank.swing)
    this.setSwing(index === -1 ? SWING_STEPS[0] : SWING_STEPS[index]!)
    // The header leaves out an even swing, so say it.
    this.showMessage(
      this.bank.swing === 50 ? 'Swing off (50%)' : `Swing ${this.bank.swing}%`
    )
  }

  // Patterns ---------------------------------------------------------------

  /**
  Switch pattern: at once when stopped, at the end of the loop when playing.
  */
  selectPattern(index: number): void {
    if (index < 0 || index >= PATTERN_SLOTS) {
      return
    }

    if (this.state.songMode) {
      // Picking a pattern goes back to looping one.
      this.set({ songMode: false, songPosition: undefined })
      this.showMessage(`Song mode off: pattern ${index + 1}`)
    }

    if (this.state.playing) {
      this.set({
        queued: index === this.schedulingPattern ? undefined : index,
        bank: { ...this.bank, current: index },
      })
      this.onBankChange(this.bank)
      return
    }

    this.set({ playingPattern: index, bank: { ...this.bank, current: index } })
    this.onBankChange(this.bank)
  }

  // Song -------------------------------------------------------------------

  /**
  Add the pattern being edited to the end of the song.
  */
  addToSong(): void {
    const { song } = this.bank
    if (song.length >= SONG_LENGTH) {
      this.showMessage(`The song is full (${SONG_LENGTH} patterns)`)
      return
    }

    this.updateBank(
      { ...this.bank, song: [...song, this.bank.current] },
      `adding pattern ${this.bank.current + 1} to the song`
    )
    this.showMessage(`Song: ${songText(this.bank.song)}`)
  }

  /**
  Take the last pattern off the end of the song.
  */
  removeFromSong(): void {
    const { song } = this.bank
    if (song.length === 0) {
      this.showMessage('The song is empty: J adds this pattern to it')
      return
    }

    this.updateBank(
      { ...this.bank, song: song.slice(0, -1) },
      `dropping pattern ${song.at(-1)! + 1} from the song`
    )
    this.keepSongPlace()
    this.showMessage(
      this.bank.song.length > 0
        ? `Song: ${songText(this.bank.song)}`
        : 'The song is empty'
    )
  }

  clearSong(): void {
    if (this.bank.song.length === 0) {
      this.showMessage('The song is empty: J adds this pattern to it')
      return
    }

    this.updateBank(
      { ...this.bank, song: [] },
      { label: 'clearing the song', cleared: 'the song' }
    )
    this.keepSongPlace()
    this.showMessage(clearedMessage('the song'))
  }

  /**
  Play the song instead of one pattern, or go back. While playing, the song
  starts from the top when the pattern playing ends.
  */
  toggleSong(): void {
    if (this.state.songMode) {
      this.set({ songMode: false, songPosition: undefined })
      this.showMessage(
        this.state.playing
          ? `Song mode off: pattern ${this.schedulingPattern + 1} loops`
          : 'Song mode off'
      )
      return
    }

    const { song } = this.bank
    if (song.length === 0) {
      this.showMessage('The song is empty: J adds this pattern to it')
      return
    }

    if (this.state.playing) {
      this.songIndex = -1
      this.set({ songMode: true, queued: undefined })
      this.showMessage(`Song mode: ${songText(song)}, after this pattern`)
      return
    }

    this.set({
      songMode: true,
      playingPattern: song[0]!,
      bank: { ...this.bank, current: song[0]! },
    })
    this.onBankChange(this.bank)
    this.showMessage(`Song mode: ${songText(song)}`)
  }

  copyPatternTo(index: number): void {
    if (index < 0 || index >= PATTERN_SLOTS || index === this.bank.current) {
      return
    }

    const patterns = this.bank.patterns.with(index, this.currentPattern)
    this.updateBank(
      { ...this.bank, patterns },
      `copying pattern ${this.bank.current + 1} to ${index + 1}`
    )
    this.showMessage(`Copied pattern ${this.bank.current + 1} to ${index + 1}`)
  }

  /**
  Change the pattern being edited; `undo` says what the change is, for U's
  message. Returns whether anything changed.
  */
  editPattern(
    change: (pattern: Pattern) => Pattern,
    undo: ChangeInfo | string = 'the last edit'
  ): boolean {
    const next = change(this.currentPattern)
    if (next === this.currentPattern) {
      return false
    }

    const patterns = this.bank.patterns.with(this.bank.current, next)
    this.updateBank({ ...this.bank, patterns }, undo)
    return true
  }

  /**
  Which of a row's own steps an edit on a step of the pattern changes: past
  a short row's end, the step it repeats there.
  */
  private ownStep(track: number, step: number): number {
    return rowStep(this.currentPattern, track, step)
  }

  toggleStep(track: number, at: number): void {
    this.editStep(track, at, toggleStep)
  }

  cycleStep(track: number, at: number): void {
    this.editStep(track, at, cycleStep)
  }

  /**
  Change a step's level, hear it while stopped, and say what it is now.
  */
  private editStep(
    track: number,
    at: number,
    change: (pattern: Pattern, track: number, step: number) => Pattern
  ): void {
    const step = this.ownStep(track, at)
    const where = `${PADS[track]!.name}, step ${step + 1}`
    this.editPattern((pattern) => change(pattern, track, step), where)
    const level = getStep(this.currentPattern, track, step)
    this.showMessage(`${where}: ${LEVEL_NAMES[level]}`)
    if (level > 0 && !this.state.playing) {
      this.preview(track, level)
    }
  }

  /**
  Step a step's chance through 100, 75, 50 and 25 %, switching it on if
  it's off.
  */
  cycleChance(track: number, at: number, direction: 1 | -1 = 1): void {
    const step = this.ownStep(track, at)
    this.editPattern(
      (pattern) => cycleChance(pattern, track, step, direction),
      `${PADS[track]!.name}, step ${step + 1}'s chance`
    )
    const chance = getChance(this.currentPattern, track, step)
    this.showMessage(
      `${PADS[track]!.name}, step ${step + 1}: ${
        chance === 100 ? 'plays every time' : `plays ${chance}% of the time`
      }`
    )
  }

  /**
  Step a step's ratchet through 1 to 4 quick hits, switching it on if it's
  off.
  */
  cycleRatchet(track: number, at: number, direction: 1 | -1 = 1): void {
    const step = this.ownStep(track, at)
    this.editPattern(
      (pattern) => cycleRatchet(pattern, track, step, direction),
      `${PADS[track]!.name}, step ${step + 1}'s quick hits`
    )
    const count = getRatchet(this.currentPattern, track, step)
    this.showMessage(
      `${PADS[track]!.name}, step ${step + 1}: ${plural(count, 'hit')}`
    )
  }

  /**
  Clear the pattern being edited. Backspace or U brings it back, and the
  message says so (DECISION 2).
  */
  clearPattern(): void {
    const what = `pattern ${this.bank.current + 1}`
    if (
      this.editPattern(clearPattern, {
        label: `clearing ${what}`,
        cleared: what,
      })
    ) {
      this.showMessage(clearedMessage(what))
    }
  }

  /**
  Clear a row, as `clearPattern` does the pattern.
  */
  clearTrack(track: number): void {
    const what = `the ${PADS[track]!.name} row`
    if (
      this.editPattern((pattern) => clearTrack(pattern, track), {
        label: `clearing ${what}`,
        cleared: what,
      })
    ) {
      this.showMessage(clearedMessage(what))
    }
  }

  /**
  Move a row a step later (1) or earlier (-1), wrapping round its length.
  */
  shiftTrack(track: number, by: 1 | -1): void {
    const { name } = PADS[track]!
    this.editPattern(
      (pattern) => shiftTrack(pattern, track, by),
      `moving the ${name} row`
    )
    this.showMessage(
      `Moved the ${name} row a step ${by === 1 ? 'later' : 'earlier'}`
    )
  }

  /**
  Keep a copy of a row's steps, with their chances and ratchets, for
  `pasteTrack`.
  */
  copyTrack(track: number): void {
    const pattern = this.currentPattern
    const length = rowLength(pattern, track)
    const row = getRow(pattern, track, length)
    this.copiedRow = {
      track,
      row: length < pattern.length ? { ...row, rowLength: length } : row,
    }
    this.showMessage(`Copied the ${PADS[track]!.name} row (P pastes it)`)
  }

  /**
  Put the copied row on a track, repeating it to fit this pattern.
  */
  pasteTrack(track: number): void {
    const copied = this.copiedRow
    if (copied === undefined) {
      this.showMessage('Nothing copied yet (Shift+P copies a row)')
      return
    }

    const from = PADS[copied.track]!.name
    const to = PADS[track]!.name
    const what = from === to ? `the ${from} row` : `the ${from} row onto ${to}`
    this.editPattern(
      (pattern) => pasteTrack(pattern, track, copied.row),
      `pasting ${what}`
    )
    this.showMessage(`Pasted ${what} (U undoes it)`)
  }

  /**
  Spread one more (1) or one fewer (-1) hit than the row has evenly over
  its length: a Euclidean rhythm.
  */
  spreadHits(track: number, change: 1 | -1): void {
    const length = rowLength(this.currentPattern, track)
    const hits = Math.max(
      0,
      Math.min(length, hitCount(this.currentPattern, track) + change)
    )
    this.editPattern(
      (pattern) => fillEuclidean(pattern, track, hits),
      `spreading the ${PADS[track]!.name} hits`
    )
    this.showMessage(
      `${PADS[track]!.name}: ${plural(hits, 'hit')} spread over ${length} steps`
    )
  }

  /**
  End a row on a step, so it plays that many steps and starts again inside
  the pattern. On the row's last step already, or the pattern's, the row
  runs the whole pattern again.
  */
  setRowEnd(track: number, step: number): void {
    const pattern = this.currentPattern
    const { name } = PADS[track]!
    const end = Math.max(1, Math.min(pattern.length, step + 1))
    const length =
      end === rowLength(pattern, track) || end === pattern.length
        ? pattern.length
        : end
    this.editPattern(
      (current) => setRowLength(current, track, length),
      `the ${name} row's end`
    )
    this.showMessage(
      length === pattern.length
        ? `${name} row: the whole pattern (${pattern.length} steps)`
        : `${name} row: ${length} steps, repeating inside ${pattern.length}`
    )
  }

  /**
  Step through the pattern lengths, stopping at the shortest and the
  longest rather than going round (which would write over the steps a
  shorter pattern keeps out of sight), and say the length. Lengthening
  repeats what's there.
  */
  cycleLength(direction: 1 | -1 = 1): void {
    const { length } = this.currentPattern
    const slot = this.bank.current + 1
    const next = (direction === 1 ? LENGTHS : LENGTHS.toReversed()).find(
      (candidate) => (direction === 1 ? candidate > length : candidate < length)
    )
    if (next === undefined) {
      this.showMessage(
        direction === 1
          ? `Pattern ${slot} is ${length} steps, the longest (Shift+L shortens)`
          : `Pattern ${slot} is ${length} steps, the shortest (L lengthens)`
      )
      return
    }

    this.editPattern(
      (pattern) => extendPattern(pattern, next),
      `pattern ${slot}'s length`
    )
    this.showMessage(`Pattern ${slot}: ${next} steps`)
  }

  // Sounds -----------------------------------------------------------------

  cycleKit(direction: 1 | -1): void {
    if (this.samples) {
      this.showMessage(
        this.samplesFromSettings
          ? 'Using your samples; take "samples" out of settings.json to pick a kit'
          : 'Using your samples; restart without --samples to pick a kit'
      )
      return
    }

    const index = KITS.findIndex((kit) => kit.name === this.bank.kit)
    const kit = KITS[(index + direction + KITS.length) % KITS.length]!
    this.updateBank({ ...this.bank, kit: kit.name }, false)
    this.set({ kitName: kit.name })
    const cached = cachedKitSounds(kit.name)
    if (cached) {
      this.switchSounds(cached)
      return
    }

    this.showMessage(`Loading the ${kit.name} kit…`)
    void this.kitLoader.load(kit).then((set) => {
      if (this.disposed || this.bank.kit !== set.name) {
        return
      }

      this.switchSounds(set)
      if (this.state.message?.startsWith('Loading')) {
        this.clearMessage()
      }
    })
  }

  private switchSounds(set: SoundSet): void {
    this.sounds = set
    this.loadSounds()
  }

  setPad(track: number, change: Partial<PadSettings>): void {
    const pad = PADS[track]
    if (!pad) {
      return
    }

    const current = this.bank.pads[pad.id]
    const next: PadSettings = {
      ...current,
      level: clampNumber(change.level ?? current.level, 0, 1.5),
      pan: clampNumber(change.pan ?? current.pan, -1, 1),
      tune: Math.round(clampNumber(change.tune ?? current.tune, -12, 12)),
      decay: clampNumber(change.decay ?? current.decay, 0.1, 1),
      mute: change.mute ?? current.mute,
    }
    // Holding a key at a limit changes nothing: keep the undo steps.
    if (
      next.level === current.level &&
      next.pan === current.pan &&
      next.tune === current.tune &&
      next.decay === current.decay &&
      next.mute === current.mute
    ) {
      return
    }

    const changed = (['level', 'pan', 'tune', 'decay', 'mute'] as const).filter(
      (key) => next[key] !== current[key]
    )
    this.updateBank(
      { ...this.bank, pads: { ...this.bank.pads, [pad.id]: next } },
      `the ${pad.name} ${changed.join(' and ')}`
    )
    if (next.tune !== current.tune || next.decay !== current.decay) {
      this.loadSound(track)
    }
  }

  /**
  Give a pad its own WAV file, or the kit's sound back (undefined). A file
  that can't be used leaves the pad as it was; returns whether it worked.
  */
  setPadSample(track: number, file: string | undefined): boolean {
    const pad = PADS[track]
    if (!pad) {
      return false
    }

    const current = this.bank.pads[pad.id]
    if (file !== undefined) {
      try {
        loadPadSample(file)
      } catch (error) {
        this.showMessage(
          `Can't use ${path.basename(file)}: ${(error as Error).message}`
        )
        return false
      }
    }

    if (current.sample !== file) {
      const { sample: _, ...rest } = current
      const next: PadSettings =
        file === undefined ? rest : { ...rest, sample: file }
      this.updateBank(
        { ...this.bank, pads: { ...this.bank.pads, [pad.id]: next } },
        `the ${pad.name} sample`
      )
    }

    // Also tries a missing file again, and reads a changed one afresh.
    this.loadSound(track, true)

    this.showMessage(
      file === undefined
        ? `${pad.name}: the kit's own sound`
        : `${pad.name}: ${path.basename(file)}`
    )
    return true
  }

  /**
  Put a saved sample set's slices on the pads as their own samples, in
  pad order: slice 1 on the kick, slice 2 on the snare and so on. Pads past
  the set's last slice, and pads whose slice can't be used, keep their
  sound. One undo step takes the whole set back off. Returns how many pads
  took a slice.
  */
  loadSliceSet(name: string, files: readonly string[]): number {
    const result = padsWithSet(this.bank.pads, files)
    const changed = result.loaded.filter(
      (id) => this.bank.pads[id].sample !== result.pads[id].sample
    )
    if (changed.length > 0) {
      this.updateBank(
        { ...this.bank, pads: result.pads },
        `loading the ${name} set`
      )
    }

    // Also tries a missing file again, and reads a set cut again in place
    // (same files, new sounds) afresh.
    for (const id of result.loaded) {
      this.loadSound(
        PADS.findIndex((pad) => pad.id === id),
        true
      )
    }

    this.showMessage(setLoadedText(name, result))
    return result.loaded.length
  }

  toggleMute(track: number): void {
    const pad = PADS[track]
    if (!pad) {
      return
    }

    const mute = !this.bank.pads[pad.id].mute
    this.setPad(track, { mute })
    this.showMessage(mute ? `${pad.name} muted` : `${pad.name} plays again`)
  }

  /**
  The pads' tuned sounds made so far. Exports shape their sounds from these
  rather than resampling every tuned pad again.
  */
  get tunedSounds(): TunedSounds {
    return this.tuned
  }

  /**
  What each pad plays now: the kit's sounds, with each pad's own sample in
  place of its sound. Exports use this.
  */
  get soundSet(): SoundSet {
    if (this.padSamples.size === 0) {
      return this.sounds
    }

    const sounds = { ...this.sounds.sounds }
    for (const [id, { sound }] of this.padSamples) {
      sounds[id] = sound
    }

    return { name: this.sounds.name, sounds }
  }

  private soundFor(id: PadId): Float32Array {
    return this.padSamples.get(id)?.sound ?? this.sounds.sounds[id]
  }

  /**
  Load or drop a pad's own sample to match the bank. A file that can't be
  loaded leaves the kit's sound on the pad, and the pad is marked missing.
  With `reload`, a file the pad already has is read again if it changed.
  */
  private syncSample(id: PadId, reload = false): void {
    const file = this.bank.pads[id].sample
    const loaded = this.padSamples.get(id)
    let problem: PadSampleProblem | undefined
    if (file === undefined) {
      this.padSamples.delete(id)
    } else if (reload || loaded?.file !== file) {
      try {
        this.padSamples.set(id, { file, sound: loadPadSample(file) })
      } catch (error) {
        this.padSamples.delete(id)
        problem = { pad: id, file, reason: (error as Error).message }
      }
    }

    if (problem) {
      this.sampleProblems.set(id, problem)
    } else {
      this.sampleProblems.delete(id)
    }

    const missing = this.state.missingSamples.has(id)
    if (missing === (problem !== undefined)) {
      return
    }

    const missingSamples = new Set(this.state.missingSamples)
    if (problem) {
      missingSamples.add(id)
    } else {
      missingSamples.delete(id)
    }

    this.set({ missingSamples })
  }

  // Undo -------------------------------------------------------------------

  /**
  Take back the last change, saying what it was.
  */
  undo(): void {
    const change = this.history.undo(this.bank)
    if (!change) {
      this.showMessage('Nothing to undo')
      return
    }

    // Hits recorded after this start a new take, with its own undo step.
    this.takeStarted = false
    this.restore(change.bank)
    this.showMessage(
      change.cleared === undefined
        ? `Undid ${change.label} · Y redoes it`
        : unclearedMessage(change.cleared)
    )
  }

  /**
  Take back the newest recorded hit that is still in its pattern: the step
  goes back to what it held before. Ctrl+Y (`bringBackHit`) or `U` brings
  the hit back.
  */
  undoHit(): HitUndo {
    // A clear just made comes back first, as in the other apps.
    if (this.history.last?.cleared !== undefined) {
      this.undo()
      return { result: 'uncleared' }
    }

    if (this.hits.budget === 0) {
      return { result: 'off' }
    }

    const hit = this.hits.takeBack({
      isGone: (each) =>
        getStep(this.bank.patterns[each.pattern]!, each.track, each.step) !==
        each.level,
    })
    if (!hit) {
      return { result: 'nothing' }
    }

    const pattern = this.bank.patterns[hit.pattern]!
    const patterns = this.bank.patterns.with(
      hit.pattern,
      setStep(pattern, hit.track, hit.step, hit.previous)
    )
    // Hits recorded after this start a new take, with its own undo step.
    this.takeStarted = false
    this.updateBank(
      { ...this.bank, patterns },
      `taking back a ${PADS[hit.track]!.name} hit`
    )
    return { result: 'undone', track: hit.track }
  }

  /**
  Bring back the hit taken back last, newest taken first. Recording a new
  hit since leaves nothing to bring back, and a step changed some other way
  since keeps its change: that hit is passed over.
  */
  bringBackHit(): HitRedo {
    // A clear Backspace took back is done again.
    if (this.history.next?.cleared !== undefined) {
      this.redo()
      return { result: 'cleared' }
    }

    if (this.hits.budget === 0) {
      return { result: 'off' }
    }

    const hit = this.hits.bringBack({
      isGone: (each) =>
        getStep(this.bank.patterns[each.pattern]!, each.track, each.step) !==
        each.previous,
    })
    if (!hit) {
      return { result: 'nothing' }
    }

    const pattern = this.bank.patterns[hit.pattern]!
    const patterns = this.bank.patterns.with(
      hit.pattern,
      setStep(pattern, hit.track, hit.step, hit.level)
    )
    this.takeStarted = false
    this.updateBank(
      { ...this.bank, patterns },
      `bringing back a ${PADS[hit.track]!.name} hit`
    )
    return { result: 'brought', track: hit.track }
  }

  /**
  The most hits Backspace can take back.
  */
  get undoHits(): number {
    return this.hits.budget
  }

  /**
  Do the change taken back last again, saying what it was.
  */
  redo(): void {
    const change = this.history.redo(this.bank)
    if (!change) {
      this.showMessage('Nothing to redo')
      return
    }

    this.takeStarted = false
    this.restore(change.bank)
    this.showMessage(
      change.cleared === undefined
        ? `Redid ${change.label}`
        : clearedMessage(change.cleared)
    )
  }

  /**
  Show that sound moved to another player, or stopped (`undefined`).
  */
  setOutputName(name = 'stopped'): void {
    this.set({ outputName: name })
  }

  /**
  Say what just happened, for a few seconds. Playing doesn't wipe it.
  */
  showMessage(message: string, options?: { readonly lasting?: boolean }): void {
    this.messages.notice(message, options)
  }

  /**
  Say that something is wrong, drawn with "!" in the error colour, until
  Esc or until `resolveProblem(id)`. The help lists it too.
  */
  showProblem(message: string, id: string = message, short?: string): void {
    this.messages.problem(message, {
      id,
      ...(short !== undefined && { short }),
    })
  }

  resolveProblem(id: string): void {
    this.messages.resolve(id)
  }

  /**
  The patterns couldn't be saved (`problem`), or were saved since
  (`undefined`): the header says "not saved" until a save works.
  */
  setSaveProblem(problem: string | undefined): void {
    if (problem === undefined) {
      this.resolveProblem('save')
    } else {
      this.showProblem(problem, 'save')
    }

    const notSaved = problem !== undefined
    if (this.state.notSaved !== notSaved) {
      this.set({ notSaved })
    }
  }

  /**
  Take the notice off the screen now. Problems stay.
  */
  clearMessage(): void {
    this.messages.clearNotice()
  }

  /**
  Mirror the message board in the state, and wake when the notice fades.
  */
  private showBoard(): void {
    const shown = this.messages.current()
    if (
      shown?.text !== this.state.shownMessage?.text ||
      shown?.kind !== this.state.shownMessage?.kind
    ) {
      this.set({ message: shown?.text, shownMessage: shown })
    }

    this.timers.clear(this.messageTimer)
    const due = this.messages.nextChange()
    if (due !== undefined) {
      // The timer is when the notice fades, whatever the clock says.
      this.messageTimer = this.timers.set(() => {
        this.messages.clearNotice()
      }, due)
    }
  }

  dispose(): void {
    this.unlink?.()
    this.link?.close()
    this.disposed = true
    this.transport.stop()
    this.clearPending()
    for (const handle of this.tuningTimers) {
      this.timers.clear(handle)
    }

    this.tuningTimers.clear()
    this.timers.clear(this.messageTimer)
    this.timers.clear(this.waitTimer)
    for (const timer of this.flashTimers.values()) {
      this.timers.clear(timer)
    }

    this.output.stopAll()
  }

  // Internals --------------------------------------------------------------

  private scheduleStep(index: number, time: number): void {
    if (index < this.countInSteps) {
      this.scheduleCountIn(index, time)
      return
    }

    const { pattern: patternIndex, step } = this.advance(index)
    const songPosition =
      this.songPlaying && this.songIndex >= 0 ? this.songIndex : undefined

    // Note repeat: held pads roll on every step, and record if recording.
    const rolls: number[] = []
    if (this.state.noteRepeat) {
      for (const [track, level] of this.held) {
        if (this.state.recording) {
          this.writeRecorded(patternIndex, track, step, level)
        }

        rolls.push(track)
      }
    }

    const hits = hitsAt(this.bank, patternIndex, step, this.random).filter(
      (hit) => !this.skipOnce.has(skipKey(patternIndex, hit.track, step))
    )
    // Skips only ever wait on the step just scheduled. One that step didn't
    // play (muted, or its chance missed) mustn't swallow a later loop's hit.
    this.skipOnce.clear()
    for (const track of rolls) {
      if (hits.every((hit) => hit.track !== track)) {
        hits.push(padHit(this.bank, track, this.held.get(track) ?? 2))
      }
    }

    // Ratchets spread their hits over the step as it's played, swing and all.
    const span =
      this.transport.stepDuration +
      this.transport.swingFor(this.position) -
      this.transport.swingFor(step)
    for (const hit of hits) {
      for (const offset of ratchetOffsets(hit)) {
        this.playHit(hit, time + offset * span)
      }
    }

    if (this.state.metronome && step % STEPS_PER_BEAT === 0) {
      this.output.play(step === 0 ? 'click-high' : 'click-low', time, {
        gain: this.clickGain,
      })
    }

    // Move the playhead and light the pads when the step is actually heard.
    const delay = (this.output.heardAt(time) - this.output.now()) * 1000
    const handle = this.timers.set(
      () => {
        this.pendingTimers.delete(handle)
        if (!this.state.playing) {
          return
        }

        let takeBar: number | undefined
        if (this.state.recording) {
          this.takeStart ??= index
          takeBar = Math.floor((index - this.takeStart) / STEPS_PER_BAR) + 1
        }

        // Steps already on their way keep no mark the song has lost.
        const place =
          songPosition !== undefined &&
          this.bank.song[songPosition] === patternIndex
            ? songPosition
            : undefined
        this.set({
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
    this.pendingTimers.add(handle)
    if (hits.length > 0) {
      this.flash(
        hits.map((hit) => hit.track),
        time
      )
    }
  }

  /**
  Add to a time a sound is scheduled for to get when it's heard, on the
  link's clock. Worked out each time: the output's clock can be nudged.
  Steps are scheduled ahead, so they don't wait the stream's lead.
  */
  private gridShift(): number {
    return this.link!.now - this.output.now() + this.output.heardDelay
  }

  /**
  Move the next bar onto the grid's bar line, making up for clocks drifting
  apart and for a tempo change part way through a bar.
  */
  private alignToGrid(time: number): number {
    const shift = this.gridShift()
    return alignBar(this.link!.grid, time + shift, BEATS_PER_BAR) - shift
  }

  /**
  Take the link's tempo when another app changed it (without sending it
  back), keep to its beat, and show who's linked.
  */
  private followGrid(): void {
    const link = this.link!
    const { tempo } = link.grid
    if (Math.abs(tempo - this.transport.tempo) > 1e-6) {
      this.transport.tempo = tempo
      this.updateBank(
        { ...this.bank, tempo: Math.round(tempo * 10) / 10 },
        false
      )
    }

    // The beat stays where it was on the grid; steps already handed out
    // went at the old tempo, so the next one moves to meet it.
    this.transport.realign()
    const sync = syncWords(link, { self: SYNC_APP })
    if (sync.join('\n') !== this.state.sync?.join('\n')) {
      this.set({ sync })
    }

    // A start still waiting may have moved, and its beats with the tempo.
    if (this.state.barWait !== undefined) {
      this.countWait()
    }
  }

  /**
  While a synced start waits for the grid's bar with nothing heard yet,
  show how many beats are left, and wake again when that changes. Read
  from the transport each time, as a tempo change can move the start.
  */
  private countWait(): void {
    this.timers.clear(this.waitTimer)
    this.waitTimer = undefined
    const first = this.transport.firstStepTime
    const wait: BarWait | undefined =
      first !== undefined && this.link
        ? {
            // Grid times are when a sound is heard.
            startsAt: first + this.gridShift(),
            now: this.link.now,
            tempo: this.link.grid.tempo,
          }
        : undefined
    const beats =
      wait === undefined ? 0 : beatsUntil(wait.startsAt, wait.now, wait.tempo)
    if (wait === undefined || beats === 0) {
      if (this.state.barWait !== undefined) {
        this.set({ barWait: undefined })
      }

      return
    }

    const shown = this.state.barWait
    if (
      shown?.tempo !== wait.tempo ||
      Math.abs(shown.startsAt - wait.startsAt) > 0.001 ||
      beatsUntil(shown.startsAt, shown.now, shown.tempo) !== beats
    ) {
      this.set({ barWait: wait })
    }

    // The count drops a beat before the start, then each beat after.
    const beat = 60 / wait.tempo
    const untilNext = wait.startsAt - wait.now - (beats - 1) * beat
    this.waitTimer = this.timers.set(
      () => {
        this.waitTimer = undefined
        this.countWait()
      },
      Math.max(1, untilNext * 1000 + 1)
    )
  }

  private scheduleCountIn(index: number, time: number): void {
    if (index % STEPS_PER_BEAT !== 0) {
      return
    }

    this.output.play(
      index % STEPS_PER_BAR === 0 ? 'click-high' : 'click-low',
      time,
      { gain: Math.min(1, this.clickGain * COUNT_IN_LIFT) }
    )
    const beatsLeft = (this.countInSteps - index) / STEPS_PER_BEAT
    const delay = (this.output.heardAt(time) - this.output.now()) * 1000
    const handle = this.timers.set(
      () => {
        this.pendingTimers.delete(handle)
        if (this.state.playing) {
          this.set({ countingIn: beatsLeft })
        }
      },
      Math.max(0, delay)
    )
    this.pendingTimers.add(handle)
  }

  private recordHit(track: number, level: Level, now: number): void {
    // The player heard each step `heardDelay` after its time, and played
    // along with what they heard.
    const heard = now - this.output.heardDelay
    const nearest = this.transport.nearestStep(heard)
    if (
      !nearest ||
      nearest.index < this.countInSteps ||
      // Waiting for the first bar of a synced start.
      Math.abs(nearest.time - heard) > this.transport.stepDuration
    ) {
      // Nothing to record into during the count-in.
      return
    }

    let target = this.stepPatterns.get(nearest.index)
    if (!nearest.scheduled) {
      // The next step hasn't been scheduled yet: it's this pattern's next
      // position, and it must not play the hit a second time.
      const pattern = this.nextPattern()
      const step = this.upcomingStep()
      target = { pattern, step }
      this.skipOnce.add(skipKey(pattern, track, step))
    }

    if (target) {
      this.writeRecorded(target.pattern, track, target.step, level)
    }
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
  Steps the transport skipped after a stall still pass, unheard, so the
  pattern stays on the grid.
  */
  private skipSteps(from: number, count: number): void {
    for (let index = from; index < from + count; index++) {
      if (index >= this.countInSteps) {
        this.advance(index)
      }
    }
  }

  /**
  A pattern starts: the one waiting, or the song's next.
  */
  private startPattern(): void {
    if (this.state.queued !== undefined) {
      this.schedulingPattern = this.state.queued
      this.set({ queued: undefined })
    } else if (!this.firstStep && this.songPlaying) {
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

    if (this.state.queued !== undefined) {
      return this.state.queued
    }

    if (this.songPlaying) {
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
      this.history.push(this.bank, { label: 'the recorded hits' })
    }

    const previous = getStep(pattern, track, step)
    const patterns = this.bank.patterns.with(
      patternIndex,
      setStep(pattern, track, step, level)
    )
    this.hits.add({ pattern: patternIndex, track, step, level, previous })
    this.updateBank({ ...this.bank, patterns }, false)
  }

  private playHit(hit: ReturnType<typeof padHit>, time: number): void {
    this.output.play(PADS[hit.track]!.id, time, {
      gain: hit.gain,
      pan: hit.pan,
      chokeGroup: hit.chokeGroup,
    })
  }

  private flash(tracks: number[], time: number): void {
    const delay = Math.max(
      0,
      (this.output.heardAt(time) - this.output.now()) * 1000
    )
    const light = () => {
      const active = new Set(this.state.active)
      for (const track of tracks) {
        active.add(track)
        this.timers.clear(this.flashTimers.get(track))
        this.flashTimers.set(
          track,
          this.timers.set(() => {
            this.flashTimers.delete(track)
            const next = new Set(this.state.active)
            next.delete(track)
            this.set({ active: next })
          }, this.flashMs)
        )
      }

      this.set({ active })
    }

    if (delay < 5) {
      light()
      return
    }

    const handle = this.timers.set(() => {
      this.pendingTimers.delete(handle)
      light()
    }, delay)
    this.pendingTimers.add(handle)
  }

  private loadSounds(): void {
    for (const track of PADS.keys()) {
      this.loadSound(track)
    }
  }

  private loadSound(track: number, reload = false): void {
    const pad = PADS[track]!
    this.syncSample(pad.id, reload)
    const sound = this.soundFor(pad.id)
    const settings = this.bank.pads[pad.id]
    if (this.tuned.ready(sound, settings.tune)) {
      this.output.load(pad.id, shapeSound(sound, settings, this.tuned))
      return
    }

    // A long sound is tuned bit by bit, so the player never runs dry. The pad
    // keeps its last sound until then.
    this.tuned.make(
      sound,
      settings.tune,
      (step) => {
        const handle = this.timers.set(() => {
          this.tuningTimers.delete(handle)
          step()
        }, 0)
        this.tuningTimers.add(handle)
      },
      () => {
        const now = this.bank.pads[pad.id]
        if (
          !this.disposed &&
          this.soundFor(pad.id) === sound &&
          now.tune === settings.tune
        ) {
          this.output.load(pad.id, shapeSound(sound, now, this.tuned))
        }
      }
    )
  }

  /**
  Change the bank. With what the change is (`undo`), U can take it back and
  says what it took back; `false` for changes U leaves alone, such as the
  tempo.
  */
  private updateBank(bank: Bank, undo: ChangeInfo | string | false): void {
    if (undo !== false) {
      this.history.push(
        this.bank,
        typeof undo === 'string' ? { label: undo } : undo
      )
    }

    this.set({ bank })
    this.onBankChange(bank)
  }

  /**
  Bring back patterns and pad settings, but keep tempo, kit and the
  pattern being played.
  */
  private restore(snapshot: Bank): void {
    const before = this.bank.pads
    const bank = {
      ...this.bank,
      patterns: snapshot.patterns,
      song: snapshot.song,
      pads: snapshot.pads,
    }
    this.set({ bank })
    this.onBankChange(bank)
    this.keepSongPlace()
    // Most undos only change steps: only pads whose sound changed are made
    // again (and any whose sample is missing, to try it again).
    for (const [track, pad] of PADS.entries()) {
      const was = before[pad.id]
      const now = bank.pads[pad.id]
      if (
        was.tune !== now.tune ||
        was.decay !== now.decay ||
        was.sample !== now.sample ||
        this.state.missingSamples.has(pad.id)
      ) {
        this.loadSound(track)
      }
    }
  }

  /**
  After the song changes while it plays: if the pattern heard is no longer
  at its place in the song, it plays out unmarked and the song goes on from
  the top.
  */
  private keepSongPlace(): void {
    if (
      this.songIndex < 0 ||
      this.bank.song[this.songIndex] === this.schedulingPattern
    ) {
      return
    }

    this.songIndex = -1
    if (this.state.songPosition !== undefined) {
      this.set({ songPosition: undefined })
    }
  }

  private clearPending(): void {
    for (const handle of this.pendingTimers) {
      this.timers.clear(handle)
    }

    this.pendingTimers.clear()
  }

  private set(change: Partial<MachineState>): void {
    if (this.disposed) {
      return
    }

    this.state = {
      ...this.state,
      ...change,
      canUndo: this.history.canUndo,
      canRedo: this.history.canRedo,
    }
    if (this.notifyPending) {
      return
    }

    this.notifyPending = true
    this.later(() => {
      this.notifyPending = false
      if (this.disposed) {
        return
      }

      for (const listener of this.listeners) {
        listener()
      }
    })
  }
}

const skipKey = (pattern: number, track: number, step: number) =>
  `${pattern}:${track}:${step}`

const clampNumber = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value))

export const clampCountIn = (bars: number): number =>
  Math.max(0, Math.min(COUNT_IN_BARS.at(-1)!, Math.round(bars)))

/**
What a step's level is called in messages.
*/
const LEVEL_NAMES: Record<Level, string> = {
  0: 'off',
  1: 'ghost',
  2: 'on',
  3: 'accent',
}

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? '' : 's'}`
