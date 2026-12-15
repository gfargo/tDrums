import path from 'node:path'
import process from 'node:process'
import type { Key } from 'ink'
import { KeyTracker, type InputMode } from '@gfargo/tsoundkit/key-tracker'
import type { SharedAction } from '@gfargo/tsoundkit/keymap'
import { normalizeKey, type KeyPress } from '@gfargo/tsoundkit/keys'
import { PATTERN_SLOTS } from '../bank.js'
import {
  listWavs,
  sampleChoices,
  unusableReason,
} from '../drums/pad-samples.js'
import { PADS, trackForKey } from '../drums/pads.js'
import {
  setPreview,
  sliceSetFiles,
  sliceSets,
  type SliceSetEntry,
} from '../drums/slice-sets.js'
import type { DrumMachine } from '../machine.js'
import { STEPS_PER_BEAT } from '../sequencer/pattern.js'
import {
  PARAMETER_STEP,
  SOUND_PARAMETERS,
  type SoundParameter,
} from './sounds.js'
import { sharedAction } from './keys.js'

export type View = 'pads' | 'steps' | 'sounds'
export const VIEWS: readonly View[] = ['pads', 'steps', 'sounds']

export type Cursor = { readonly track: number; readonly step: number }

export type ControlsState = {
  readonly view: View
  readonly cursor: Cursor
  readonly parameter: SoundParameter
  readonly showHelp: boolean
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
  The saved sample sets while the list to load one from is open, or
  undefined when it is closed.
  */
  readonly sets: readonly SliceSetEntry[] | undefined
  /**
  The set picked in that list.
  */
  readonly setIndex: number
}

export type ControlsOptions = {
  readonly machine: DrumMachine
  readonly initialView?: View
  /**
  Write the current pattern to WAV and MIDI files; returns a message, at
  once or when the files are written.
  */
  readonly onExport?: () => string | Promise<string>
  /**
  Hand the terminal back to the shell (Ctrl+Z). Playback and recording stop
  first.
  */
  readonly onSuspend?: () => void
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
  Runs a callback once the key being handled is done. Defaults to
  setImmediate; tests can run it at once.
  */
  readonly later?: (callback: () => void) => void
}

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
  private readonly onExport: (() => string | Promise<string>) | undefined
  private exporting = false
  private readonly onSuspend: (() => void) | undefined
  private readonly sampleFolder: string
  private readonly slicesFolder: string | undefined
  private readonly tracker: KeyTracker
  private readonly accents = new Map<string, boolean>()
  private readonly later: (callback: () => void) => void
  // Counts the sets picked in the list, so a preview read after the pick has
  // moved on, or the list has closed, stays quiet.
  private previews = 0

  constructor({
    machine,
    initialView = 'pads',
    onExport,
    onSuspend,
    sampleFolder = process.cwd(),
    slicesFolder,
    later = setImmediate,
  }: ControlsOptions) {
    this.machine = machine
    this.later = later
    this.onExport = onExport
    this.onSuspend = onSuspend
    this.sampleFolder = sampleFolder
    this.slicesFolder = slicesFolder
    this.state = {
      view: initialView,
      cursor: { track: 0, step: 0 },
      parameter: 'level',
      showHelp: false,
      mode: 'unknown',
      samples: [],
      unusable: new Set(),
      sets: undefined,
      setIndex: 0,
    }
    this.tracker = new KeyTracker({
      onDown: (key) => {
        const track = trackForKey(key)
        if (track === undefined) {
          return
        }

        machine.padDown(track, this.accents.get(key) ?? false)
        this.set({ cursor: { ...this.state.cursor, track } })
      },
      onUp(key) {
        const track = trackForKey(key)
        if (track !== undefined) {
          machine.padUp(track)
        }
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
  Feed one key from Ink's `useInput`.
  */
  handleInput(input: string, key: Key): void {
    this.handle(normalizeKey(input, key))
  }

  /**
  Export, saying so while a long one is written. Another press meanwhile
  waits for it rather than starting a second.
  */
  private export(): void {
    const { machine, onExport } = this
    if (!onExport) {
      return
    }

    if (this.exporting) {
      machine.showMessage('Still exporting…', 3)
      return
    }

    const result = onExport()
    if (typeof result === 'string') {
      machine.showMessage(result, 6)
      return
    }

    this.exporting = true
    machine.showMessage('Exporting…', 600)
    void result
      .catch((error: unknown) =>
        error instanceof Error
          ? `Export failed: ${error.message}`
          : 'Export failed'
      )
      .then((message) => {
        this.exporting = false
        machine.showMessage(message, 6)
      })
  }

  handle(press: KeyPress): void {
    if (press.char === '' && press.name === undefined) {
      // A modifier key on its own.
      return
    }

    const track = press.ctrl || press.meta ? undefined : trackForKey(press.char)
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

  dispose(): void {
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
    if (this.tracker.mode !== this.state.mode) {
      this.set({ mode: this.tracker.mode })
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
    const { machine } = this
    const { track } = this.cursor
    const pad = PADS[track]!
    const current = machine.bank.pads[pad.id].sample
    const choices = sampleChoices(this.readSamples(), current)
    const at = choices.indexOf(current)
    let target = Math.max(
      0,
      Math.min(choices.length - 1, at + direction * (press.shift ? 4 : 1))
    )
    const unusable = new Set(this.state.unusable)
    const skipped: Array<{ file: string; reason: string }> = []
    let landed = false
    while (target !== at) {
      const file = choices[target]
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
      target += direction
      if (target < 0 || target >= choices.length) {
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
  `: open the list of saved sample sets on the Sounds screen, or close it.
  */
  private toggleSets(): void {
    if (this.state.sets !== undefined) {
      this.closeSets()
      return
    }

    this.set({
      sets: sliceSets(this.slicesFolder),
      setIndex: 0,
      view: 'sounds',
      showHelp: false,
    })
  }

  /**
  Keys while the list of sample sets is open: ↑ ↓ pick a set and play it,
  Enter loads it onto the pads, and Esc or ` closes the list. The pads,
  Space and Ctrl+Z still work; other keys wait until the list is closed.
  */
  private setsCommand(press: KeyPress): void {
    const { sets = [], setIndex } = this.state
    if (press.name === 'up' || press.name === 'down') {
      const index = Math.max(
        0,
        Math.min(sets.length - 1, setIndex + (press.name === 'up' ? -1 : 1))
      )
      if (index !== setIndex) {
        this.set({ setIndex: index })
        this.previewSet(sets[index])
      }

      return
    }

    if (press.name === 'return') {
      this.loadSet(sets[setIndex])
      return
    }

    if (press.name === 'escape' || (press.char === '`' && !press.ctrl)) {
      this.closeSets()
      return
    }

    const action = sharedAction(press)
    if (action === 'playStop' || action === 'suspend') {
      this.sharedCommand(action, press)
    }
  }

  /**
  Play the set picked in the list once it's read, after this key, unless
  another set has been picked or the list closed by then. A set that can't
  be read stays quiet.
  */
  private previewSet(entry: SliceSetEntry | undefined): void {
    this.previews++
    if (entry === undefined) {
      return
    }

    const preview = this.previews

    this.later(() => {
      if (preview !== this.previews || this.state.sets === undefined) {
        return
      }

      let sound: Float32Array
      try {
        sound = setPreview(entry.folder)
      } catch {
        return
      }

      this.machine.previewSound(sound)
    })
  }

  /**
  Close the list of sets, cutting off the set playing.
  */
  private closeSets(change: Partial<ControlsState> = {}): void {
    this.previews++
    this.machine.stopPreview()
    this.set({ ...change, sets: undefined })
  }

  /**
  Put a set's slices on the pads, close the list, and show the pads'
  samples.
  */
  private loadSet(entry: SliceSetEntry | undefined): void {
    if (entry === undefined) {
      // Nothing saved yet: the list says how to make a set.
      return
    }

    const { machine } = this
    let files: string[]
    try {
      files = sliceSetFiles(entry.folder)
    } catch (error) {
      machine.showMessage(
        `Can't load ${entry.name}: ${(error as Error).message}`,
        6
      )
      // Read the list again: a set that can't be read drops out of it.
      const sets = sliceSets(this.slicesFolder)
      this.set({
        sets,
        setIndex: Math.max(0, Math.min(this.state.setIndex, sets.length - 1)),
      })
      return
    }

    this.closeSets({ parameter: 'sample' })
    machine.loadSliceSet(entry.name, files)
  }

  /**
  The actions tDrums shares with tPiano and tBand (see keys.ts).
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
        this.clear()
        break
      }

      case 'tempoDown':
      case 'tempoUp': {
        const step = press.shift ? 5 : 1
        machine.nudgeTempo(action === 'tempoUp' ? step : -step)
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

      case 'help': {
        this.set({ showHelp: !this.state.showHelp })
        break
      }

      case 'silence': {
        if (this.state.showHelp) {
          this.set({ showHelp: false })
        } else {
          this.tracker.releaseAll()
          machine.panic()
        }

        break
      }

      case 'suspend': {
        this.suspend()
        break
      }

      // Ink quits on Ctrl+C; tDrums has no layers and no grid to snap to.
      case 'quit':
      case 'takeBackLayer':
      case 'quantize': {
        break
      }
    }
  }

  /**
  Backslash: clear the row on the cursor, or the whole pattern on the Pads
  screen.
  */
  private clear(): void {
    const { machine } = this
    if (this.state.view === 'pads') {
      machine.clearPattern()
      machine.showMessage(
        `Cleared pattern ${machine.bank.current + 1} (u to undo)`
      )
    } else {
      const { track } = this.cursor
      machine.clearTrack(track)
      machine.showMessage(`Cleared ${PADS[track]!.name} (u to undo)`)
    }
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
    this.tracker.releaseAll()
    machine.panic()
    this.onSuspend()
  }

  /**
  Backspace or Shift+U: take back the last recorded hit, or undo as usual
  when hit-by-hit undo is off.
  */
  private undoHit(): void {
    const { machine } = this
    const taken = machine.undoHit()
    if (taken.result === 'undone') {
      machine.showMessage(`Took back a ${PADS[taken.track]!.name} hit`)
    } else if (taken.result === 'off') {
      machine.undo()
    } else {
      machine.showMessage(
        'No recorded hits to take back (U undoes the last change)'
      )
    }
  }

  /**
  Ctrl+Y: bring back the last hit Backspace took back, or redo as usual when
  hit-by-hit undo is off.
  */
  private bringBackHit(): void {
    const { machine } = this
    const brought = machine.bringBackHit()
    if (brought.result === 'brought') {
      machine.showMessage(`Brought back a ${PADS[brought.track]!.name} hit`)
    } else if (brought.result === 'off') {
      machine.redo()
    } else {
      machine.showMessage('Nothing to bring back')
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

    const { view } = this.state
    const { cursor } = this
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
          machine.clearSong()
        } else {
          machine.toggleSong()
        }
      },
      '\\'() {
        // Shift+\ (|) ends the row on the cursor; plain \ clears.
        if (!press.shift) {
          return
        }

        if (view === 'steps') {
          machine.setRowEnd(cursor.track, cursor.step)
        } else {
          machine.showMessage('| ends a row on the Steps screen')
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
        // Shift+U takes back a hit, like Backspace (see keys.ts).
        machine.undo()
      },
      y() {
        machine.redo()
      },
      '`': () => {
        this.toggleSets()
      },
    }
    actions[char]?.()
  }
}
