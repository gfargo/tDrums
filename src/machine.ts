import path from 'node:path'
import { clickSounds } from '@gfargo/tsoundkit/click'
import { realTimers, type Timers } from '@gfargo/tsoundkit/stream'
import { MessageBoard } from '@gfargo/tsoundkit/messages'
import type { JamButton } from '@gfargo/tsoundkit/jam'
import { syncWords } from '@gfargo/tsoundkit/sync'
import { TapTempo } from '@gfargo/tsoundkit/tempo'
import {
  clearedMessage,
  unclearedMessage,
  UndoHistory,
} from '@gfargo/tsoundkit/undo'
import { fileReason } from '@gfargo/tsoundkit/text'
import type { AudioOutput } from './audio/output.js'
import { PATTERN_SLOTS, SONG_LENGTH, type Bank } from './bank.js'
import { BankHistory, type ChangeInfo } from './history.js'
import { findKit, KITS } from './drums/kits.js'
import { PADS } from './drums/pads.js'
import { loadPadSample } from './drums/pad-samples.js'
import { inlineKitLoader, type KitLoader } from './drums/kit-loader.js'
import { padsWithSet, setLoadedText } from './drums/slice-sets.js'
import {
  cachedKitSounds,
  kitSounds,
  type PadSettings,
  type SoundSet,
  type TunedSounds,
} from './drums/sounds.js'
import { SYNTH_RATE } from './drums/synth.js'
import { padHit } from './hits.js'
import {
  getStep,
  levelGain,
  setStep,
  STEPS_PER_BEAT,
  type Level,
  type Pattern,
} from './sequencer/pattern.js'
import {
  clampSwing,
  clampTempo,
  MAX_TEMPO,
  MIN_TEMPO,
  Transport,
} from './sequencer/transport.js'
import { SYNC_APP } from './sync.js'
import { PadSounds } from './machine/pad-sounds.js'
import { PatternEditor } from './machine/patterns.js'
import { playHit, Scheduler } from './machine/scheduler.js'
import {
  clampClickVolume,
  clampCountIn,
  clampFlashSeconds,
  clampNumber,
  plural,
  songText,
  STEPS_PER_BAR,
  SWING_STEPS,
  type HitRedo,
  type HitUndo,
  type MachineCore,
  type MachineOptions,
  type MachineState,
  type RecordedHit,
} from './machine/state.js'
import { SyncFollower } from './machine/sync.js'

export {
  clampCountIn,
  COUNT_IN_BARS,
  DEFAULT_CLICK_VOLUME,
  DEFAULT_FLASH_SECONDS,
  MAX_FLASH_SECONDS,
  MIN_FLASH_SECONDS,
  songText,
  SWING_STEPS,
  type HitRedo,
  type HitUndo,
  type MachineOptions,
  type MachineState,
} from './machine/state.js'

/**
The sound and choke group a sample set's preview plays under, so each one
cuts off the one before.
*/
const SET_PREVIEW = 'set-preview'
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
  private readonly sync: SyncFollower | undefined
  private readonly samples: SoundSet | undefined
  private readonly samplesFromSettings: boolean
  private readonly kitLoader: KitLoader
  private readonly sounds: PadSounds
  private readonly scheduler: Scheduler
  private readonly editor: PatternEditor
  private readonly onBankChange: (bank: Bank) => void
  private readonly history = new BankHistory(UNDO_LIMIT)
  private readonly hits: UndoHistory<RecordedHit>
  private readonly flashTimers = new Map<number, unknown>()
  private readonly flashMs: number
  private readonly pendingTimers = new Set<unknown>()
  private readonly held = new Map<number, Level>()
  // What the count-in key turns back on.
  private readonly countInWhenOn: number
  private readonly taps = new TapTempo({ min: MIN_TEMPO, max: MAX_TEMPO })
  private messageTimer: unknown
  /**
  What the message line says: notices, which fade, and problems, which stay
  until Esc or until they come right, and are listed in the help.
  */
  readonly messages: MessageBoard
  private readonly later: (callback: () => void) => void
  // Whether listeners are waiting to hear of a change.
  private notifyPending = false
  private disposed = false

  constructor(options: MachineOptions) {
    this.output = options.output
    this.timers = options.timers ?? realTimers
    this.samples = options.samples
    this.samplesFromSettings = options.samplesFromSettings ?? false
    this.kitLoader = options.kitLoader ?? inlineKitLoader
    this.onBankChange = options.onBankChange ?? (() => undefined)
    const random = options.random ?? Math.random
    this.later = options.later ?? setImmediate
    const countIn = clampCountIn(options.countIn ?? 1)
    // How loud the metronome clicks; the count-in is a little louder.
    const clickGain = clampClickVolume(options.clickVolume)
    this.flashMs = clampFlashSeconds(options.flashSeconds) * 1000
    this.hits = new UndoHistory(options.undoHits)
    this.messages = new MessageBoard({ now: () => this.output.now() * 1000 })
    this.messages.subscribe(() => {
      this.showBoard()
    })
    this.countInWhenOn = countIn > 0 ? countIn : 1
    const { bank } = options
    const kit = findKit(bank.kit) ?? KITS[0]!
    const sounds = this.samples ?? kitSounds(kit)
    this.state = {
      bank: { ...bank, kit: kit.name },
      playing: false,
      recording: false,
      metronome: false,
      noteRepeat: false,
      muted: false,
      playingOn: undefined,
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
      kitName: sounds.name,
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
    const core: MachineCore = {
      output: this.output,
      timers: this.timers,
      getState: () => this.state,
      set: (change) => {
        this.set(change)
      },
      updateBank: (next, undo) => {
        this.updateBank(next, undo)
      },
    }
    this.transport = new Transport({
      clock: () => this.output.now(),
      timers: this.timers,
      tempo: bank.tempo,
      swing: bank.swing,
      lookahead: options.lookahead,
      onStep: (index, time) => {
        this.scheduler.scheduleStep(index, time)
      },
      stepOf: (index) => this.scheduler.stepOf(index),
      onSkip: (from, count) => {
        this.scheduler.skipSteps(from, count)
      },
      alignBar: options.sync
        ? (time) => this.sync!.alignToGrid(time)
        : undefined,
    })
    this.scheduler = new Scheduler({
      ...core,
      transport: this.transport,
      held: this.held,
      pending: this.pendingTimers,
      history: this.history,
      hits: this.hits,
      random,
      clickGain,
      songPlaying: () => this.songPlaying,
      flash: (tracks, time) => {
        this.flash(tracks, time)
      },
    })
    this.editor = new PatternEditor({
      ...core,
      showMessage: (message) => {
        this.showMessage(message)
      },
      preview: (track, level) => {
        this.preview(track, level)
      },
    })
    this.sounds = new PadSounds(
      { ...core, isDisposed: () => this.disposed },
      sounds
    )
    this.sync = options.sync
      ? new SyncFollower({ ...core, transport: this.transport }, options.sync)
      : undefined
    this.sync?.start()

    const clicks = clickSounds(SYNTH_RATE)
    this.output.load('click-high', clicks.high)
    this.output.load('click-low', clicks.low)
    this.sounds.loadAll()
    this.sampleNotice = this.sounds.problemText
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
  padDown(track: number, level: Level = 2): void {
    if (PADS[track] === undefined) {
      return
    }

    this.held.set(track, level)
    const now = this.output.now()
    this.sound(track, level, now)
    this.flash([track], now)
    if (!this.state.playing) {
      return
    }

    if (this.state.recording) {
      this.scheduler.recordHit(track, level, now)
    } else {
      this.scheduler.hearHit(track, level, now)
    }
  }

  padUp(track: number): void {
    this.held.delete(track)
  }

  releaseAllPads(): void {
    this.held.clear()
  }

  private sound(track: number, level: Level, time: number): void {
    if (!this.state.muted) {
      playHit(this.output, padHit(this.bank, track, level), time)
    }
  }

  /**
  Audition a pad without recording it.
  */
  preview(track: number, level: Level = 2): void {
    const now = this.output.now()
    this.sound(track, level, now)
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

    // With REC armed, a bar of clicks first, so the take starts on the
    // downbeat.
    const countInSteps = this.state.recording
      ? this.state.countIn * STEPS_PER_BAR
      : 0
    const pattern = this.scheduler.begin(
      countInSteps,
      this.state.queued ?? this.bank.current
    )
    this.set({
      playing: true,
      countingIn: countInSteps > 0 ? countInSteps / STEPS_PER_BEAT : undefined,
      takeBar: undefined,
      playingPattern: pattern,
      queued: undefined,
      songPosition: this.songPlaying ? 0 : undefined,
      bank: { ...this.bank, current: pattern },
    })
    // Past any lead a stream mixes ahead, so the first step isn't pushed
    // later than the rest.
    let at =
      this.output.now() + 0.03 + (this.output.latency - this.output.heardDelay)
    if (this.sync) {
      // Wait for the other apps' next bar, so the pattern's first bar (after
      // any count-in) is heard on it.
      at = this.sync.startTime(countInSteps / STEPS_PER_BAR)
    }

    this.transport.start(at)
    this.sync?.countWait()
  }

  stop(): void {
    if (!this.state.playing) {
      return
    }

    this.transport.stop()
    this.clearPending()
    this.sync?.stopWaiting()
    // Hits already handed to the output for the next moment don't play.
    this.output.cancelScheduled()
    // The next hits recorded start a new take with its own undo step.
    this.scheduler.stopped()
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
  What a MIDI controller's button does. They do what the keys do, but Play
  only plays and Stop only stops, up and down pick the kit, and the track buttons the
  pattern.
  */
  pressButton(button: JamButton): void {
    switch (button) {
      case 'play': {
        this.play()
        break
      }

      case 'stop': {
        this.stop()
        break
      }

      case 'restart': {
        this.stop()
        this.play()
        break
      }

      case 'record': {
        this.toggleRecord()
        break
      }

      case 'loop': {
        // Ends the take and lets the pattern play on, or plays it.
        if (this.state.recording) {
          this.toggleRecord()
        }

        this.play()
        break
      }

      case 'capture': {
        this.capture()
        break
      }

      case 'click': {
        this.toggleMetronome()
        break
      }

      case 'quantize': {
        this.showMessage('Hits land on the steps already')
        break
      }

      case 'undo': {
        this.undo()
        break
      }

      case 'mute': {
        this.toggleMuteAll()
        break
      }

      case 'previous': {
        this.cycleKit(-1)
        break
      }

      case 'next': {
        this.cycleKit(1)
        break
      }

      case 'previousTrack': {
        this.stepPattern(-1)
        break
      }

      case 'nextTrack': {
        this.stepPattern(1)
        break
      }
    }
  }

  /**
  Silence every pad, or bring them back, whatever each one's own mute.
  */
  toggleMuteAll(): void {
    const muted = !this.state.muted
    this.set({ muted })
    this.showMessage(muted ? 'Muted the drums' : 'The drums are back')
  }

  /**
  In a jam, `app` is the one the MIDI controller plays now.
  */
  setPlayingOn(app: string, active: boolean): void {
    this.set({ playingOn: active ? undefined : app })
  }

  /**
  Silence everything that is ringing.
  */
  panic(): void {
    this.output.stopAll()
    this.held.clear()
  }

  /**
  Write what was just played over the pattern into it, though nothing was
  recording.
  */
  capture(): void {
    if (this.state.recording) {
      this.showMessage("It's recording already, so what you play is kept")
      return
    }

    if (!this.state.playing) {
      this.showMessage('Play the pattern and play over it, then capture that')
      return
    }

    const count = this.scheduler.captureHits()
    this.showMessage(
      count === 0
        ? 'Nothing to capture yet: play over the pattern first'
        : `Captured ${plural(count, 'hit')} into the pattern`
    )
  }

  toggleRecord(): void {
    const recording = !this.state.recording
    if (!recording && this.state.countingIn !== undefined) {
      // Called off during the count-in: nothing was going to play yet.
      this.set({ recording })
      this.stop()
      return
    }

    this.scheduler.newTake()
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
    this.sync?.setTempo(tempo)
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
        queued: index === this.scheduler.pattern ? undefined : index,
        bank: { ...this.bank, current: index },
      })
      this.onBankChange(this.bank)
      return
    }

    this.set({ playingPattern: index, bank: { ...this.bank, current: index } })
    this.onBankChange(this.bank)
  }

  /**
  Switch to the pattern before or after this one, round to the other end.
  */
  private stepPattern(by: 1 | -1): void {
    const index = (this.bank.current + by + PATTERN_SLOTS) % PATTERN_SLOTS
    this.selectPattern(index)
    this.showMessage(`Pattern ${index + 1}`)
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
    this.scheduler.keepSongPlace()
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
    this.scheduler.keepSongPlace()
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
          ? `Song mode off: pattern ${this.scheduler.pattern + 1} loops`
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
      this.scheduler.songNext()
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
    this.editor.copyPatternTo(index)
  }

  /**
  Copy the pattern into the next empty one, and go on with the copy.
  */
  copyToNext(): void {
    const from = this.bank.current
    const slot = this.editor.copyToNext()
    if (slot === undefined) {
      return
    }

    this.selectPattern(slot)
    this.showMessage(
      `Copied pattern ${from + 1} to ${slot + 1}, and you're on the copy`
    )
  }

  /**
  Change the pattern being edited; `undo` says what the change is, for U's
  message. Returns whether anything changed.
  */
  editPattern(
    change: (pattern: Pattern) => Pattern,
    undo: ChangeInfo | string = 'the last edit'
  ): boolean {
    return this.editor.editPattern(change, undo)
  }

  toggleStep(track: number, at: number): void {
    this.editor.toggleStep(track, at)
  }

  cycleStep(track: number, at: number): void {
    this.editor.cycleStep(track, at)
  }

  /**
  Step a step's chance through 100, 75, 50 and 25 %, switching it on if
  it's off.
  */
  cycleChance(track: number, at: number, direction: 1 | -1 = 1): void {
    this.editor.cycleChance(track, at, direction)
  }

  /**
  Step a step's ratchet through 1 to 4 quick hits, switching it on if it's
  off.
  */
  cycleRatchet(track: number, at: number, direction: 1 | -1 = 1): void {
    this.editor.cycleRatchet(track, at, direction)
  }

  /**
  Clear the pattern being edited. Backspace or U brings it back, and the
  message says so (DECISION 2).
  */
  clearPattern(): void {
    this.editor.clearPattern()
  }

  /**
  Clear a row, as `clearPattern` does the pattern.
  */
  clearTrack(track: number): void {
    this.editor.clearTrack(track)
  }

  /**
  Move a row a step later (1) or earlier (-1), wrapping round its length.
  */
  shiftTrack(track: number, by: 1 | -1): void {
    this.editor.shiftTrack(track, by)
  }

  /**
  Keep a copy of a row's steps, with their chances and ratchets, for
  `pasteTrack`.
  */
  copyTrack(track: number): void {
    this.editor.copyTrack(track)
  }

  /**
  Put the copied row on a track, repeating it to fit this pattern.
  */
  pasteTrack(track: number): void {
    this.editor.pasteTrack(track)
  }

  /**
  Spread one more (1) or one fewer (-1) hit than the row has evenly over
  its length: a Euclidean rhythm.
  */
  spreadHits(track: number, change: 1 | -1): void {
    this.editor.spreadHits(track, change)
  }

  /**
  End a row on a step, so it plays that many steps and starts again inside
  the pattern. On the row's last step already, or the pattern's, the row
  runs the whole pattern again.
  */
  setRowEnd(track: number, step: number): void {
    this.editor.setRowEnd(track, step)
  }

  /**
  Step through the pattern lengths, stopping at the shortest and the
  longest rather than going round (which would write over the steps a
  shorter pattern keeps out of sight), and say the length. Lengthening
  repeats what's there.
  */
  cycleLength(direction: 1 | -1 = 1): void {
    this.editor.cycleLength(direction)
  }

  /**
  Play the pattern twice as one, the second half a copy to change.
  */
  doubleLength(): void {
    this.editor.doubleLength()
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
      this.sounds.use(cached)
      return
    }

    this.showMessage(`Loading the ${kit.name} kit…`)
    void this.kitLoader.load(kit).then((set) => {
      if (this.disposed || this.bank.kit !== set.name) {
        return
      }

      this.sounds.use(set)
      if (this.state.message?.startsWith('Loading')) {
        this.clearMessage()
      }
    })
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
      this.sounds.load(track)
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
          `Can't use ${path.basename(file)}: ${fileReason(error)}`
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
    this.sounds.load(track, true)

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
      this.sounds.load(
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
    return this.sounds.tuned
  }

  /**
  What each pad plays now: the kit's sounds, with each pad's own sample in
  place of its sound. Exports use this.
  */
  get soundSet(): SoundSet {
    return this.sounds.soundSet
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
    this.scheduler.endTake()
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
    this.scheduler.endTake()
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
    this.scheduler.endTake()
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

    this.scheduler.endTake()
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
    this.sync?.close()
    this.disposed = true
    this.transport.stop()
    this.clearPending()
    this.sounds.dispose()
    this.timers.clear(this.messageTimer)
    this.sync?.stopWaiting()
    for (const timer of this.flashTimers.values()) {
      this.timers.clear(timer)
    }

    this.output.stopAll()
  }

  // Internals --------------------------------------------------------------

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
    this.scheduler.keepSongPlace()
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
        this.sounds.load(track)
      }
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
