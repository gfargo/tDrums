import { wholeNumberReason } from '@gfargo/tsoundkit/cli'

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
