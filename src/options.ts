import { wholeNumberReason } from '@gfargo/tsoundkit/cli'
import type { MidiGroup } from '@gfargo/tsoundkit/midi-input'

// Checks for command-line flags. Each returns an error message for a bad
// value, or undefined when the value is fine (or not given).

export {
  flagProblem,
  wholeNumberReason,
  wholeNumberProblem as checkWholeNumber,
} from '@gfargo/tsoundkit/cli'

/**
The most bars of clicks before recording starts.
*/
export const MAX_COUNT_IN = 2

/**
Why a count-in can't be used, worded to follow its name: `must be a whole
number of bars from 0 to 2`. `--count-in` and the countIn setting both
give it.
*/
export const countInReason = (value: number): string | undefined =>
  wholeNumberReason(value, 0, MAX_COUNT_IN, 'bars')

/**
What to say when the midi setting leaves out both parts of a controller that
play the pads, as `auto:knobs` does, or undefined when one is there.
*/
export const midiPartsProblem = (
  parts: readonly MidiGroup[]
): string | undefined =>
  parts.includes('pads') || parts.includes('keys')
    ? undefined
    : `MIDI: only pads and keys play tDrums, not ${parts.join(' or ')}: try auto:pads`
