import {
  formatBinding,
  keyMap,
  matchesBinding,
  type ActionKeys,
  type KeyMap,
  type SharedAction,
} from '@gfargo/tsoundkit/keymap'
import type { KeyPress } from '@gfargo/tsoundkit/keys'
import { PADS } from '../drums/pads.js'

/**
The keys tDrums shares with tPiano, tBand, tBass, tSynth and tSampler, from
tSoundKit's key map, with tDrums's own changes:

- Backspace takes back the last hit, as it takes back the last note in
  tPiano and tBand, and Shift+U still does too. The Delete key reads as
  Backspace here, so it takes back a hit as well. Only the shared `\`
  clears the row (the whole pattern on the Pads screen).
- tDrums has no layers to take back, so Shift+Backspace does nothing.
- Ctrl+Y brings back the hits Backspace took back, newest first. Plain Y
  is still redo, which works on whole changes like U's undo.
- T still taps the tempo, B still turns the click on and off, O still
  exports and `/` still opens the help, beside the shared 0, 9 and ?.
- 5 and 8 pick patterns, so the click stays on B, and there is no snap to
  a grid, for new hits or for the loop: steps are always on it.
- ` opens the sample sets, as in the other apps that play them.
*/
export const KEYS = keyMap({
  record: { label: 'record what you play' },
  playStop: { label: 'play / stop' },
  takeBackNote: {
    keys: [
      { name: 'backspace', shift: false },
      { char: 'u', shift: true },
    ],
    label: 'take back the last hit',
  },
  takeBackLayer: undefined,
  bringBack: { label: 'bring back a hit' },
  clear: { label: 'clear row or pattern' },
  tempoDown: { label: 'tempo down (Shift: 5)' },
  tempoUp: { label: 'tempo up (Shift: 5)' },
  tapTempo: {
    keys: [{ char: '0', shift: false }, { char: 't' }],
    label: 'tap the tempo',
  },
  click: { keys: [{ char: 'b' }], label: 'click on / off' },
  quantize: undefined,
  snapLoop: undefined,
  exportMidi: {
    keys: [{ char: '9', shift: false }, { char: 'o' }],
    label: 'export WAV and MIDI',
  },
  sampleSets: { label: 'load a sample set' },
  help: {
    keys: [
      { char: '/', shift: true },
      { char: '/', shift: false },
    ],
    label: 'this help',
  },
  silence: { label: 'silence, or close help' },
  suspend: { label: 'suspend (fg comes back)' },
  quit: { label: 'quit (saves patterns)' },
})

/**
The keys only tDrums has, for checking that none lands on a shared one.
*/
export const APP_KEYS: Record<string, ActionKeys> = {
  pads: {
    keys: PADS.map((pad) => ({ char: pad.key })),
    label: 'play',
  },
  patterns: {
    keys: ['1', '2', '3', '4', '5', '6', '7', '8'].map((char) => ({ char })),
    label: 'switch or copy pattern',
  },
  move: {
    keys: [
      { name: 'up' },
      { name: 'down' },
      { name: 'left' },
      { name: 'right' },
    ],
    label: 'move',
  },
  screens: { keys: [{ name: 'tab' }], label: 'next / previous screen' },
  step: {
    keys: [
      { char: '.', shift: false },
      { char: ',', shift: false },
    ],
    label: 'step, accent, sound',
  },
  chance: { keys: [{ char: ';' }], label: 'chance a step plays' },
  ratchet: { keys: [{ char: "'" }], label: 'quick hits in a step' },
  shiftRow: {
    keys: [
      { char: ',', shift: true },
      { char: '.', shift: true },
    ],
    label: 'shift the row, or sound ×4',
  },
  copyRow: {
    keys: [{ char: 'p', shift: true }],
    label: 'copy the row',
  },
  pasteRow: {
    keys: [{ char: 'p', shift: false }],
    label: 'paste the row',
  },
  spreadHits: { keys: [{ char: 'h' }], label: 'spread hits evenly' },
  song: {
    keys: [{ char: 'j' }, { char: 'k' }],
    label: 'add to / play the song',
  },
  rowEnd: {
    keys: [{ char: '\\', shift: true }],
    label: 'end the row here',
  },
  kits: { keys: [{ char: '[' }, { char: ']' }], label: 'kit' },
  swing: { keys: [{ char: 'g' }], label: 'swing' },
  repeat: { keys: [{ char: 'n' }], label: 'note repeat' },
  countIn: { keys: [{ char: 'i' }], label: 'count-in' },
  mute: { keys: [{ char: 'm' }], label: 'mute' },
  length: { keys: [{ char: 'l' }], label: 'pattern length' },
  undo: { keys: [{ char: 'u', shift: false }], label: 'undo' },
  redo: { keys: [{ char: 'y' }], label: 'redo' },
}

/**
The shared action a key press stands for, if any.
*/
export const sharedAction = (press: KeyPress): SharedAction | undefined => {
  // Alt+key has always done what the key does in tDrums.
  const plain = { ...press, meta: false }
  for (const [action, { keys }] of Object.entries(KEYS)) {
    if (keys.some((binding) => matchesBinding(binding, plain))) {
      return action as SharedAction
    }
  }

  return undefined
}

/**
How the help writes a shared action's keys: `0, T`.
*/
export const keysFor = (action: keyof KeyMap): string =>
  (KEYS[action]?.keys ?? []).map((binding) => formatBinding(binding)).join(', ')

/**
A shared action's help label.
*/
export const labelFor = (action: keyof KeyMap): string =>
  KEYS[action]?.label ?? ''

/**
The keys a player can put the pads on: unshifted letters, digits and
punctuation, as the terminal reports them.
*/
const PAD_KEYS = new Set("abcdefghijklmnopqrstuvwxyz0123456789`-=[];',./\\")

/**
What another key does already, if pressing it, with or without Shift,
would do something else in tDrums.
*/
const keyInUse = (char: string): string | undefined => {
  for (const shift of [false, true]) {
    const press: KeyPress = {
      char,
      name: undefined,
      shift,
      ctrl: false,
      meta: false,
      type: undefined,
    }
    const shared = sharedAction(press)
    if (shared !== undefined) {
      return labelFor(shared)
    }

    for (const [name, { keys, label }] of Object.entries(APP_KEYS)) {
      if (
        name !== 'pads' &&
        keys.some((binding) => matchesBinding(binding, press))
      ) {
        return label
      }
    }
  }

  return undefined
}

/**
Why these can't be the pad keys, one for each track in order, worded to
follow the setting's name, or undefined when they can.
*/
export const padKeysReason = (keys: readonly string[]): string | undefined => {
  if (keys.length !== PADS.length || keys.some((key) => !PAD_KEYS.has(key))) {
    return `must be ${PADS.length} lowercase keys, one for each pad`
  }

  const repeated = keys.find((key, index) => keys.indexOf(key) !== index)
  if (repeated !== undefined) {
    return `has ${repeated.toUpperCase()} twice`
  }

  for (const key of keys) {
    const use = keyInUse(key)
    if (use !== undefined) {
      return `can't use ${key.toUpperCase()}, which is already ${use}`
    }
  }

  return undefined
}
