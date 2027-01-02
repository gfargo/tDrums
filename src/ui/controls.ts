import path from 'node:path'
import process from 'node:process'
import type { Key } from 'ink'
import { KeyTracker, type InputMode } from '@gfargo/tsoundkit/key-tracker'
import type { SharedAction } from '@gfargo/tsoundkit/keymap'
import { midiButton } from '@gfargo/tsoundkit/jam'
import type { MidiInput, MidiInputEvent } from '@gfargo/tsoundkit/midi-input'
import {
  KEY_RELEASE_TEXT,
  helpOwnsKey,
  helpPageStep,
  turnHelpPage,
} from '@gfargo/tsoundkit/ink'
import { ConfirmTwice } from '@gfargo/tsoundkit/confirm'
import { normalizeKey, type KeyPress } from '@gfargo/tsoundkit/keys'
import {
  SetPicker,
  type SampleSetInfo,
  type SetPickerState,
} from '@gfargo/tsoundkit/sample-sets'
import { PATTERN_SLOTS } from '../bank.js'
import {
  isPadSampleKept,
  listWavs,
  preloadPadSamples,
  sampleChoices,
  unusableReason,
  type SampleWorker,
} from '../drums/pad-samples.js'
import { midiHit } from '../drums/midi.js'
import { PADS, trackForKey } from '../drums/pads.js'
import { sliceSetFiles } from '../drums/slice-sets.js'
import { SYNTH_RATE } from '../drums/synth.js'
import type { DrumMachine } from '../machine.js'
import {
  hitCount,
  isEmpty,
  STEPS_PER_BEAT,
  type Level,
} from '../sequencer/pattern.js'
import {
  PARAMETER_STEP,
  SOUND_PARAMETERS,
  type SoundParameter,
} from './sounds.js'
import { sharedAction } from './keys.js'

/**
The press a question waits for: \ for clearing the row or pattern, Shift+K
for clearing the song.
*/
const askKey = (press: KeyPress): string | undefined => {
  if (sharedAction(press) === 'clear') {
    return 'clear'
  }

  return press.char === 'k' && press.shift && !press.ctrl && !press.meta
    ? 'clearSong'
    : undefined
}

/**
What an export says: where it went, or what went wrong (`problem`), which
stays on screen until Esc.
*/
export type ExportResult = string | { readonly problem: string }

export type View = 'pads' | 'steps' | 'sounds'
export const VIEWS: readonly View[] = ['pads', 'steps', 'sounds']

export type Cursor = { readonly track: number; readonly step: number }

export type ControlsState = {
  readonly view: View
  readonly cursor: Cursor
  readonly parameter: SoundParameter
  readonly showHelp: boolean
  /**
  The help's page on screen, from 0, while it is open.
  */
  readonly helpPage: number
  readonly mode: InputMode
  /**
  The WAV files in the sample folder, read when the sample setting is
  picked.
  */
  readonly samples: readonly string[]
  /**
  Files in the folder that `,` `.` found they can't use, marked in the
  strip.
  */
  readonly unusable: ReadonlySet<string>
  /**
  The sample set picker (tSoundKit's) while it's open, or undefined when
  it is closed.
  */
  readonly sets: SetPickerState | undefined
  /**
  The MIDI devices that play the pads, by name.
  */
  readonly midiDevices: readonly string[]
}

export type ControlsOptions = {
  readonly machine: DrumMachine
  readonly initialView?: View
  /**
  Write the current pattern to WAV and MIDI files; returns a message, at
  once or when the files are written.
  */
  readonly onExport?: () => ExportResult | Promise<ExportResult>
  /**
  Hand the terminal back to the shell (Ctrl+Z). Playback and recording stop
  first.
  */
  readonly onSuspend?: () => void
  /**
  End the app (Ctrl+C, or the key the keys setting gives quit). The patterns
  are saved on the way out, so it never asks first.
  */
  readonly onQuit?: () => void
  /**
  Where pads' samples are picked from. Defaults to the working folder.
  */
  readonly sampleFolder?: string
  /**
  Where saved sample sets are listed from. Defaults to tSoundKit's shared
  slices folder.
  */
  readonly slicesFolder?: string
  /**
  Reads samples and sets off the main thread, so the beat never waits on a
  decode. Without it they are read as the key is pressed.
  */
  readonly worker?: SampleWorker
}

/**
How many files `,` and `.` read ahead on the worker: the one to land on,
and the next few in case it can't be used.
*/
const READ_AHEAD = 4

/**
Keys that edit the step under the cursor, or end its row: . , ; ' and,
with Shift, < > and |.
*/
const STEP_KEYS = new Set(['.', ',', ';', "'", '\\'])

// Held keys that should keep going.
const REPEATING_NAMES = new Set(['up', 'down', 'left', 'right'])
const REPEATING_CHARS = new Set(['-', '=', ',', '.'])

/**
Turns key presses into drum machine actions and keeps the screen's own state
(view, cursor, chosen sound setting). Kept out of React so keys that arrive
in one chunk, before a render, each see what the key before them did.
*/
export class Controls {
  private state: ControlsState
  private readonly listeners = new Set<() => void>()
  private readonly machine: DrumMachine
  private readonly onExport:
    (() => ExportResult | Promise<ExportResult>) | undefined

  private exporting = false
  /**
  A clear that waits for its key to be pressed again (\ to clear, Shift+K
  to clear the song): it lapses after 3 s or at any other key, and holding
  the key never confirms it.
  */
  private readonly confirmer: ConfirmTwice
  private readonly onSuspend: (() => void) | undefined
  private readonly onQuit: (() => void) | undefined
  private readonly sampleFolder: string
  private readonly tracker: KeyTracker
  private readonly accents = new Map<string, boolean>()
  /**
  What holds each pad down, by pad key or MIDI key: a pad is let go, and
  stops repeating, once nothing holds it.
  */
  private readonly holding = new Map<string, number>()
  private readonly picker: SetPicker
  private readonly worker: SampleWorker | undefined
  /**
  The sample or set being read on the worker, cancelled by the next.
  */
  private reading: AbortController | undefined
  /**
  Where `,` and `.` step from while a sample is being read: the file it will
  land on, so holding the key keeps going.
  */
  private steppingTo: { track: number; file: string | undefined } | undefined

  constructor({
    machine,
    initialView = 'pads',
    onExport,
    onSuspend,
    onQuit,
    sampleFolder = process.cwd(),
    slicesFolder,
    worker,
  }: ControlsOptions) {
    this.machine = machine
    this.worker = worker
    this.onExport = onExport
    this.onSuspend = onSuspend
    this.onQuit = onQuit
    this.sampleFolder = sampleFolder
    this.confirmer = new ConfirmTwice({
      onCancel({ message }) {
        // Take the question down, unless something else was said since.
        if (machine.getState().message === message) {
          machine.clearMessage()
        }
      },
    })
    this.state = {
      view: initialView,
      cursor: { track: 0, step: 0 },
      parameter: 'level',
      showHelp: false,
      helpPage: 0,
      mode: 'unknown',
      samples: [],
      unusable: new Set(),
      sets: undefined,
      midiDevices: [],
    }
    // The pads play a set's slices as they were recorded, so its preview
    // isn't levelled either.
    this.picker = new SetPicker({
      ...(slicesFolder !== undefined && { directory: slicesFolder }),
      sampleRate: SYNTH_RATE,
      list: { first: 'hits' },
      closeKeys: ['`'],
      onChange: (sets) => {
        this.set({ sets })
      },
      preview(sound) {
        if (sound === undefined) {
          machine.stopPreview()
        } else {
          machine.previewSound(sound)
        }
      },
    })
    this.tracker = new KeyTracker({
      onDown: (key) => {
        const track = trackForKey(key)
        if (track === undefined) {
          return
        }

        this.strike(key, track, this.accents.get(key) ? 3 : 2)
      },
      onUp: (key) => {
        this.letGo(key)
      },
    })
  }

  getState = (): ControlsState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
  Play the pads from MIDI devices, as they come and go. Returns a function
  that stops listening.
  */
  listenToMidi(midi: Pick<MidiInput, 'listen' | 'devices'>): () => void {
    const { machine } = this
    this.set({ midiDevices: [...midi.devices] })
    return midi.listen({
      event: (event) => {
        this.handleMidi(event)
      },
      devices: ({ connected, gone }) => {
        this.set({ midiDevices: [...midi.devices] })
        machine.resolveProblem('midi')
        const changes = [
          ...(connected.length > 0
            ? [`${connected.join(', ')} connected`]
            : []),
          ...(gone.length > 0 ? [`${gone.join(', ')} unplugged`] : []),
        ]
        machine.showMessage(changes.join('; '))
      },
      problem(text) {
        machine.showProblem(text, 'midi')
      },
    })
  }

  /**
  How many pages the help has at the window's size now. The app sets it as
  it draws, so ↑ ↓ Page Up and Page Down know whether they turn pages.
  */
  private helpPages = 1

  setHelpPages(pages: number): void {
    this.helpPages = pages
  }

  /**
  Feed one key from Ink's `useInput`. While the help is open and has more
  than one page, ↑ ↓ Page Up and Page Down turn its pages.
  */
  handleInput(input: string, key: Key): void {
    if (this.state.showHelp && helpOwnsKey(key, this.helpPages)) {
      const step = helpPageStep(key)
      if (step !== 0) {
        this.set({
          helpPage: turnHelpPage(this.state.helpPage, step, this.helpPages),
        })
      }

      return
    }

    this.handle(normalizeKey(input, key))
  }

  /**
  A MIDI pad or key plays the pad on its General MIDI note, on any channel,
  as hard as it is struck. It isn't a key the help or a picker could want,
  so it plays behind them too.
  */
  private handleMidi(event: MidiInputEvent): void {
    if (event.type === 'noteOff') {
      this.letGo(event.key)
      return
    }

    // A controller's button calls off a question, as any other key does.
    if (midiButton(event) !== undefined) {
      this.confirmer.key(undefined, 'press')
      return
    }

    // A hit rings out by itself, so the sustain pedal has nothing to hold,
    // and no knob or wheel is mapped.
    if (event.type !== 'noteOn') {
      return
    }

    // As any other key does, it calls off a question.
    this.confirmer.key(undefined, 'press')
    const hit = midiHit(event)
    if (hit === undefined) {
      this.machine.messages.notice(
        `No pad plays MIDI note ${event.note}: try 36 kick, 38 snare, 42 hat`,
        { once: 'midi-note' }
      )
      return
    }

    this.strike(event.key, hit.track, hit.level)
  }

  private strike(key: string, track: number, level: Level): void {
    this.holding.set(key, track)
    this.machine.padDown(track, level)
    this.set({ cursor: { ...this.state.cursor, track } })
  }

  private letGo(key: string): void {
    const track = this.holding.get(key)
    if (track === undefined) {
      return
    }

    this.holding.delete(key)
    if (!new Set(this.holding.values()).has(track)) {
      this.machine.padUp(track)
    }
  }

  /**
  Let go of every pad and silence what is ringing.
  */
  private silence(): void {
    this.tracker.releaseAll()
    this.holding.clear()
    this.machine.panic()
  }

  /**
  Export, saying so while a long one is written. Another press meanwhile
  waits for it rather than starting a second. A failed export is a problem,
  which stays until Esc or the next export that works.
  */
  private export(): void {
    const { machine, onExport } = this
    if (!onExport) {
      return
    }

    if (this.exporting) {
      machine.showMessage('Still exporting…')
      return
    }

    const result = onExport()
    if (!(result instanceof Promise)) {
      this.exported(result)
      return
    }

    this.exporting = true
    // Stays until the outcome replaces it.
    machine.showMessage('Exporting…', { lasting: true })
    void result
      .catch((error: unknown) => ({
        problem:
          error instanceof Error
            ? `Export failed: ${error.message}`
            : 'Export failed',
      }))
      .then((outcome) => {
        this.exporting = false
        this.exported(outcome)
      })
  }

  /**
  Say how an export went: a notice when it worked, a problem when it
  didn't.
  */
  private exported(outcome: ExportResult): void {
    const { machine } = this
    machine.clearMessage()
    if (typeof outcome === 'string') {
      machine.resolveProblem('export')
      machine.showMessage(outcome)
    } else {
      machine.showProblem(outcome.problem, 'export')
    }
  }

  handle(press: KeyPress): void {
    if (press.char === '' && press.name === undefined) {
      // A modifier key on its own.
      return
    }

    // Quit works from everywhere: the help, the pickers, the too-small
    // screen. Only the press quits, not its repeat or release.
    if (press.type !== 'release' && sharedAction(press) === 'quit') {
      if (press.type !== 'repeat') {
        this.onQuit?.()
      }

      return
    }

    // Every key first: any other key calls off a question.
    this.confirmer.key(askKey(press), press.type)

    const track = press.ctrl || press.meta ? undefined : trackForKey(press.char)
    if (this.state.showHelp && !this.actsBehindHelp(press, track)) {
      return
    }

    if (track !== undefined) {
      if (press.type !== 'release') {
        this.accents.set(press.char, press.shift)
      }

      this.tracker.handle(press.char, press.type)
      this.syncMode()
      return
    }

    // Everything else acts once, on press, apart from a few keys that
    // should keep going while held.
    if (press.type === 'release') {
      return
    }

    if (press.type === 'repeat') {
      if (
        REPEATING_NAMES.has(press.name ?? '') ||
        REPEATING_CHARS.has(press.char)
      ) {
        this.command(press)
      }

      return
    }

    if (press.type === undefined) {
      this.tracker.noteLegacyInput()
    }

    this.syncMode()
    this.command(press)
  }

  /**
  While the help is open, the keys behind it don't act (DECISION 5): only
  its own (? / and Esc close it), Ctrl+Z, and the release of a pad held
  when it opened, so no pad is left sounding.
  */
  private actsBehindHelp(press: KeyPress, track: number | undefined): boolean {
    if (track !== undefined) {
      return press.type === 'release'
    }

    const action = sharedAction(press)
    return action === 'help' || action === 'silence' || action === 'suspend'
  }

  dispose(): void {
    this.confirmer.dispose()
    this.picker.close()
    this.tracker.dispose()
    this.listeners.clear()
  }

  private get cursor(): Cursor {
    // The pattern may have got shorter since the cursor moved.
    const { length } = this.machine.currentPattern
    const { cursor } = this.state
    return { ...cursor, step: Math.min(cursor.step, length - 1) }
  }

  private set(change: Partial<ControlsState>): void {
    this.state = { ...this.state, ...change }
    for (const listener of this.listeners) {
      listener()
    }
  }

  private syncMode(): void {
    if (this.tracker.mode === this.state.mode) {
      return
    }

    this.set({ mode: this.tracker.mode })
    // Said once, not kept in the header: the help says it as well.
    if (this.tracker.mode === 'estimated') {
      this.machine.messages.notice(KEY_RELEASE_TEXT.estimated, {
        once: 'releases',
        short: 'Key releases are estimated here',
      })
    }
  }

  private moveCursor(tracks: number, steps: number): void {
    const { length } = this.machine.currentPattern
    const { cursor } = this
    this.set({
      cursor: {
        track: (cursor.track + tracks + PADS.length) % PADS.length,
        step: (((cursor.step + steps) % length) + length) % length,
      },
    })
  }

  private changeSound(direction: 1 | -1, press: KeyPress): void {
    const { parameter } = this.state
    if (parameter === 'sample') {
      this.changeSample(direction, press)
      return
    }

    const { track } = this.cursor
    const pad = PADS[track]!
    const current = this.machine.bank.pads[pad.id][parameter]
    const step = PARAMETER_STEP[parameter] * (press.shift ? 4 : 1)
    this.machine.setPad(track, {
      [parameter]: Math.round((current + direction * step) * 100) / 100,
    })
    this.machine.preview(track)
  }

  /**
  Read the sample folder again, so files added since show up.
  */
  private readSamples(): readonly string[] {
    const samples = listWavs(this.sampleFolder)
    const same =
      samples.length === this.state.samples.length &&
      samples.every((file, index) => file === this.state.samples[index])
    if (!same) {
      this.set({ samples })
    }

    return this.state.samples
  }

  /**
  Step the pad to the next (1) or previous (-1) of the kit's sound and the
  folder's WAV files (Shift: four along), passing over files that can't be
  used and saying why.
  */
  private changeSample(direction: 1 | -1, press: KeyPress): void {
    const { track } = this.cursor
    const pad = PADS[track]!
    const current =
      this.steppingTo?.track === track
        ? this.steppingTo.file
        : this.machine.bank.pads[pad.id].sample
    const choices = sampleChoices(this.readSamples(), current)
    const at = choices.indexOf(current)
    const target = Math.max(
      0,
      Math.min(choices.length - 1, at + direction * (press.shift ? 4 : 1))
    )
    const ahead: string[] = []
    for (
      let index = target;
      index >= 0 && index < choices.length && ahead.length < READ_AHEAD;
      index += direction
    ) {
      const file = choices[index]
      if (file !== undefined) {
        ahead.push(file)
      }
    }

    const { worker } = this
    if (worker === undefined || ahead.every((file) => isPadSampleKept(file))) {
      this.steppingTo = undefined
      this.stepSample({ track, choices, at, target, direction })
      return
    }

    // The pad keeps its sound until the new one is read.
    this.reading?.abort()
    const reading = new AbortController()
    this.reading = reading
    this.steppingTo = { track, file: choices[target] }
    this.machine.showMessage(
      `${pad.name}: reading ${path.basename(choices[target] ?? '')}…`
    )
    void preloadPadSamples(ahead, worker, reading.signal).then(() => {
      if (reading.signal.aborted) {
        return
      }

      this.reading = undefined
      this.steppingTo = undefined
      const now = sampleChoices(
        this.state.samples,
        this.machine.bank.pads[pad.id].sample
      )
      const landing = now.indexOf(choices[target])
      if (landing === -1) {
        return
      }

      this.stepSample({
        track,
        choices: now,
        at: now.indexOf(this.machine.bank.pads[pad.id].sample),
        target: landing,
        direction,
      })
    })
  }

  /**
  Put the sample at `target` in `choices` on the pad, or the first usable one
  past it going `direction`, saying why any were passed over.
  */
  private stepSample({
    track,
    choices,
    at,
    target,
    direction,
  }: {
    track: number
    choices: ReadonlyArray<string | undefined>
    at: number
    target: number
    direction: 1 | -1
  }): void {
    const { machine } = this
    const pad = PADS[track]!
    const unusable = new Set(this.state.unusable)
    const skipped: Array<{ file: string; reason: string }> = []
    let landed = false
    let next = target
    while (next !== at) {
      const file = choices[next]
      const reason = file === undefined ? undefined : unusableReason(file)
      if (reason === undefined) {
        if (file !== undefined) {
          unusable.delete(file)
        }

        landed = machine.setPadSample(track, file)
        break
      }

      unusable.add(file!)
      skipped.push({ file: file!, reason })
      next += direction
      if (next < 0 || next >= choices.length) {
        break
      }
    }

    this.set({ unusable })
    const last = skipped.at(-1)
    if (!landed) {
      // Nothing usable that way.
      if (last) {
        machine.showMessage(
          `Can't use ${path.basename(last.file)}: ${last.reason}`
        )
      }

      return
    }

    if (last) {
      const name = machine.bank.pads[pad.id].sample
      const why =
        skipped.length === 1
          ? `${path.basename(last.file)}: ${last.reason}`
          : `${skipped.length} files that can't be used`
      machine.showMessage(
        `${pad.name}: ${name === undefined ? "the kit's own sound" : path.basename(name)} (skipped ${why})`
      )
    }

    machine.preview(track)
  }

  private command(press: KeyPress): void {
    if (this.state.sets !== undefined) {
      this.setsCommand(press)
      return
    }

    const action = sharedAction(press)
    if (action !== undefined) {
      this.sharedCommand(action, press)
    } else if (press.ctrl) {
      // No other key takes Ctrl.
    } else if (press.name === undefined) {
      this.characterCommand(press)
    } else {
      this.namedCommand(press)
    }
  }

  /**
  `: open the sample set picker on the Sounds screen. While it's open the
  picker has the keys: ↑ ↓ move to a set and play it, Enter loads it onto
  the pads, and Esc or ` closes it.
  */
  private openSets(): void {
    this.set({ view: 'sounds', showHelp: false })
    this.picker.open()
  }

  /**
  Keys while the picker is open. The pads, Space and Ctrl+Z still work;
  other keys wait until it's closed.
  */
  private setsCommand(press: KeyPress): void {
    const step = this.picker.key(press)
    if (step.kind === 'choose') {
      this.loadSet(step.set)
      return
    }

    if (step.kind !== 'none') {
      return
    }

    const action = sharedAction(press)
    if (action === 'playStop' || action === 'suspend') {
      this.sharedCommand(action, press)
    }
  }

  /**
  Put a set's slices on the pads, close the picker, and show the pads'
  samples. A set that can't be loaded is marked in the picker with why,
  and the picker stays open.
  */
  private loadSet(set: SampleSetInfo): void {
    let files: string[]
    try {
      files = sliceSetFiles(set.folder)
    } catch (error) {
      this.picker.failed(set.name, (error as Error).message)
      return
    }

    const { worker } = this
    const onPads = files.slice(0, PADS.length)
    if (worker === undefined || onPads.every((file) => isPadSampleKept(file))) {
      this.putSet(set, files)
      return
    }

    // Read on the worker; the pads keep playing what they have meanwhile,
    // and picking another set cancels this one.
    this.reading?.abort()
    this.steppingTo = undefined
    const reading = new AbortController()
    this.reading = reading
    this.machine.showMessage(`Reading ${set.name}…`)
    void preloadPadSamples(onPads, worker, reading.signal).then(() => {
      if (reading.signal.aborted) {
        return
      }

      this.reading = undefined
      this.putSet(set, files)
    })
  }

  private putSet(set: SampleSetInfo, files: readonly string[]): void {
    if (this.machine.loadSliceSet(set.name, files) === 0) {
      this.picker.failed(set.name, 'no slice could be used')
      return
    }

    this.picker.close()
    this.set({ parameter: 'sample' })
  }

  /**
  The actions tDrums shares with the other apps (see keys.ts).
  */
  private sharedCommand(action: SharedAction, press: KeyPress): void {
    const { machine } = this
    switch (action) {
      case 'record': {
        machine.toggleRecord()
        break
      }

      case 'playStop': {
        machine.togglePlay()
        break
      }

      case 'takeBackNote': {
        this.undoHit()
        break
      }

      case 'bringBack': {
        this.bringBackHit()
        break
      }

      case 'clear': {
        this.clear(press)
        break
      }

      case 'tempoDown':
      case 'tempoUp': {
        this.nudgeTempo(action, press)
        break
      }

      case 'tapTempo': {
        machine.tapTempo()
        break
      }

      case 'click': {
        machine.toggleMetronome()
        break
      }

      case 'exportMidi': {
        this.export()
        break
      }

      case 'sampleSets': {
        this.openSets()
        break
      }

      case 'help': {
        this.set({ showHelp: !this.state.showHelp, helpPage: 0 })
        break
      }

      case 'silence': {
        if (this.state.showHelp) {
          this.set({ showHelp: false })
        } else {
          // Hides the problems shown (the help still lists them) and
          // silences everything.
          machine.messages.dismiss()
          this.silence()
        }

        break
      }

      case 'suspend': {
        this.suspend()
        break
      }

      // Quit is handled first, in handle(); tDrums has no layers and no
      // grid to snap to.
      case 'quit':
      case 'takeBackLayer':
      case 'quantize':
      case 'snapLoop': {
        break
      }
    }
  }

  /**
  - and =: tempo down or up by 1, or by 5 with Shift.
  */
  private nudgeTempo(action: 'tempoDown' | 'tempoUp', press: KeyPress): void {
    const step = press.shift ? 5 : 1
    this.machine.nudgeTempo(action === 'tempoUp' ? step : -step)
  }

  /**
  Backslash: clear the row on the cursor, or the whole pattern on the Pads
  screen, on the second press. Backspace or U brings it back.
  */
  private clear(press: KeyPress): void {
    const { machine } = this
    if (this.state.view === 'pads') {
      const slot = machine.bank.current + 1
      if (isEmpty(machine.currentPattern)) {
        this.confirmer.cancel()
        machine.showMessage(`Pattern ${slot} is empty already`)
        return
      }

      this.ask(
        'clear',
        String.raw`Press \ again to clear pattern ${slot}`,
        () => {
          machine.clearPattern()
        },
        press
      )
    } else {
      const { track } = this.cursor
      const { name } = PADS[track]!
      if (hitCount(machine.currentPattern, track) === 0) {
        this.confirmer.cancel()
        machine.showMessage(`${name} is empty already`)
        return
      }

      this.ask(
        'clear',
        String.raw`Press \ again to clear the ${name} row`,
        () => {
          machine.clearTrack(track)
        },
        press
      )
    }
  }

  /**
  Ask `message`, or do `change` on the second press while it stands.
  */
  private ask(
    key: string,
    message: string,
    change: () => void,
    press: KeyPress
  ): void {
    if (this.confirmer.ask(key, message, change, press.type) === 'asked') {
      this.machine.showMessage(message)
    }
  }

  /**
  Shift+K clears the song on its second press, as \ does a pattern.
  */
  private clearSong(press: KeyPress): void {
    const { machine } = this
    if (machine.bank.song.length === 0) {
      this.confirmer.cancel()
      machine.clearSong()
      return
    }

    this.ask(
      'clearSong',
      'Press Shift+K again to clear the song',
      () => {
        machine.clearSong()
      },
      press
    )
  }

  private namedCommand(press: KeyPress): void {
    const { view } = this.state
    switch (press.name) {
      case 'tab': {
        const index = VIEWS.indexOf(view)
        const next =
          (index + (press.shift ? -1 : 1) + VIEWS.length) % VIEWS.length
        this.set({ view: VIEWS[next]! })
        if (this.state.view === 'sounds' && this.state.parameter === 'sample') {
          this.readSamples()
        }

        break
      }

      case 'up':
      case 'down': {
        this.moveCursor(press.name === 'up' ? -1 : 1, 0)
        break
      }

      case 'left':
      case 'right': {
        this.horizontal(press.name === 'left' ? -1 : 1, press)
        break
      }

      // Shared actions, handled before this. Shift+Backspace does nothing.
      case 'backspace':
      case 'escape':
      case 'return':
      case 'space':
      case undefined: {
        break
      }
    }
  }

  private horizontal(direction: 1 | -1, press: KeyPress): void {
    const { view, parameter } = this.state
    if (view === 'sounds') {
      const index = SOUND_PARAMETERS.indexOf(parameter)
      const next =
        (index + direction + SOUND_PARAMETERS.length) % SOUND_PARAMETERS.length
      this.set({ parameter: SOUND_PARAMETERS[next]! })
      if (SOUND_PARAMETERS[next] === 'sample') {
        this.readSamples()
      }

      return
    }

    this.moveCursor(0, direction * (press.shift ? STEPS_PER_BEAT : 1))
    if (view === 'pads') {
      this.set({ view: 'steps' })
    }
  }

  /**
  Ctrl+Z: stop everything so nothing plays (or catches up) while the program
  is stopped, then let the shell have the terminal.
  */
  private suspend(): void {
    if (this.onSuspend === undefined) {
      return
    }

    const { machine } = this
    if (machine.getState().recording) {
      machine.toggleRecord()
    }

    machine.stop()
    // Keys held now won't report a release while the program is stopped.
    this.silence()
    this.onSuspend()
  }

  /**
  Backspace: take back the last recorded hit, or undo as usual
  when hit-by-hit undo is off.
  */
  private undoHit(): void {
    const { machine } = this
    const taken = machine.undoHit()
    switch (taken.result) {
      case 'undone': {
        machine.showMessage(`Took back a ${PADS[taken.track]!.name} hit`)
        break
      }

      case 'off': {
        machine.undo()
        break
      }

      case 'nothing': {
        machine.showMessage(
          'No recorded hits to take back (U undoes the last change)'
        )
        break
      }

      // The machine said what came back.
      case 'uncleared': {
        break
      }
    }
  }

  /**
  Ctrl+Y: bring back the last hit Backspace took back, or redo as usual when
  hit-by-hit undo is off.
  */
  private bringBackHit(): void {
    const { machine } = this
    const brought = machine.bringBackHit()
    switch (brought.result) {
      case 'brought': {
        machine.showMessage(`Brought back a ${PADS[brought.track]!.name} hit`)
        break
      }

      case 'off': {
        machine.redo()
        break
      }

      case 'nothing': {
        machine.showMessage('Nothing to bring back')
        break
      }

      // The machine said what it cleared again.
      case 'cleared': {
        break
      }
    }
  }

  private characterCommand(press: KeyPress): void {
    const { char } = press
    const { machine } = this
    if (char >= '1' && char <= String(PATTERN_SLOTS)) {
      const slot = Number(char) - 1
      if (press.shift) {
        machine.copyPatternTo(slot)
      } else {
        machine.selectPattern(slot)
      }

      return
    }

    // The step keys act on the cursor, which the Pads screen doesn't draw:
    // they go to the Steps screen first, and act there (DECISION 13).
    if (this.state.view === 'pads' && STEP_KEYS.has(char)) {
      this.set({ view: 'steps' })
    }

    const { view } = this.state
    const { cursor } = this
    const askToClearSong = (): void => {
      this.clearSong(press)
    }

    const actions: Record<string, () => void> = {
      '.': () => {
        if (view === 'sounds') {
          this.changeSound(1, press)
        } else if (view === 'steps' && press.shift) {
          // >: move the row a step later.
          machine.shiftTrack(cursor.track, 1)
        } else {
          machine.toggleStep(cursor.track, cursor.step)
        }
      },
      ',': () => {
        if (view === 'sounds') {
          this.changeSound(-1, press)
        } else if (view === 'steps' && press.shift) {
          // <: move the row a step earlier.
          machine.shiftTrack(cursor.track, -1)
        } else {
          machine.cycleStep(cursor.track, cursor.step)
        }
      },
      ';'() {
        if (view !== 'sounds') {
          machine.cycleChance(cursor.track, cursor.step, press.shift ? -1 : 1)
        }
      },
      "'"() {
        if (view !== 'sounds') {
          machine.cycleRatchet(cursor.track, cursor.step, press.shift ? -1 : 1)
        }
      },
      p() {
        if (press.shift) {
          machine.copyTrack(cursor.track)
        } else {
          machine.pasteTrack(cursor.track)
        }
      },
      h() {
        machine.spreadHits(cursor.track, press.shift ? -1 : 1)
      },
      j() {
        if (press.shift) {
          machine.removeFromSong()
        } else {
          machine.addToSong()
        }
      },
      k() {
        if (press.shift) {
          askToClearSong()
        } else {
          machine.toggleSong()
        }
      },
      '\\'() {
        // Shift+\ (|) ends the row on the cursor; plain \ clears.
        if (view === 'steps' && press.shift) {
          machine.setRowEnd(cursor.track, cursor.step)
        }
      },
      '['() {
        machine.cycleKit(-1)
      },
      ']'() {
        machine.cycleKit(1)
      },
      g() {
        machine.cycleSwing()
      },
      n() {
        machine.toggleNoteRepeat()
      },
      i() {
        machine.toggleCountIn()
      },
      m() {
        machine.toggleMute(cursor.track)
      },
      l() {
        machine.cycleLength(press.shift ? -1 : 1)
      },
      u() {
        // Shift+U does nothing: Backspace takes back a hit (see keys.ts).
        if (!press.shift) {
          machine.undo()
        }
      },
      y() {
        machine.redo()
      },
    }
    actions[char]?.()
  }
}
