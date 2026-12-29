import type { ShownMessage } from '@gfargo/tsoundkit/messages'
import type { Timers } from '@gfargo/tsoundkit/stream'
import type { BarWait } from '@gfargo/tsoundkit/sync'
import type { AudioOutput } from '../audio/output.js'
import type { Bank } from '../bank.js'
import type { ChangeInfo } from '../history.js'
import type { PadId } from '../drums/pads.js'
import type { KitLoader } from '../drums/kit-loader.js'
import type { SoundSet } from '../drums/sounds.js'
import { STEPS_PER_BEAT, type Level } from '../sequencer/pattern.js'
import type { BeatLink } from '../sync.js'

/**
How loud the metronome clicks unless the clickVolume setting says.
*/
export const DEFAULT_CLICK_VOLUME = 0.5

export const clampClickVolume = (volume: number | undefined): number =>
  volume !== undefined && Number.isFinite(volume)
    ? Math.max(0, Math.min(1, volume))
    : DEFAULT_CLICK_VOLUME

/**
How long a pad stays lit after a hit unless the flash setting says.
*/
export const DEFAULT_FLASH_SECONDS = 0.09
export const MIN_FLASH_SECONDS = 0.02
export const MAX_FLASH_SECONDS = 0.5

export const clampFlashSeconds = (seconds: number | undefined): number =>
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
  Every pad silent at once, whatever each one's own mute. The click plays on.
  */
  readonly muted: boolean
  /**
  The other app in the jam that the MIDI controller plays now, if one does.
  */
  readonly playingOn: string | undefined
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
export type RecordedHit = {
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
export const BEATS_PER_BAR = 4
export const STEPS_PER_BAR = STEPS_PER_BEAT * BEATS_PER_BAR

/**
A song as the screen numbers its patterns: `1 1 2 3`.
*/
export const songText = (song: readonly number[]): string =>
  song.map((slot) => slot + 1).join(' ')

export const SWING_STEPS = [50, 54, 58, 62, 66, 70] as const

export const clampCountIn = (bars: number): number =>
  Math.max(0, Math.min(COUNT_IN_BARS.at(-1)!, Math.round(bars)))

export const clampNumber = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value))

export const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? '' : 's'}`

/**
What the drum machine's parts share: the output and timers, and the state,
which they read and change through the machine.
*/
export type MachineCore = {
  readonly output: AudioOutput
  readonly timers: Timers
  readonly getState: () => MachineState
  readonly set: (change: Partial<MachineState>) => void
  /**
  Change the bank. With what the change is (`undo`), U can take it back and
  says what it took back; `false` for changes U leaves alone, such as the
  tempo.
  */
  readonly updateBank: (bank: Bank, undo: ChangeInfo | string | false) => void
}
