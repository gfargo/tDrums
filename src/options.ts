// Checks for command-line flags. Each returns an error message for a bad
// value, or undefined when the value is fine (or not given).

/**
The problem with a flag's value, as `--name reason`, or undefined when the
value is fine or wasn't typed. `reason` is the check the settings file uses
for the same thing, so the two give the same words.
*/
export const flagProblem = <T>(
  name: string,
  value: T | undefined,
  reason: (value: T) => string | undefined
): string | undefined => {
  const why = value === undefined ? undefined : reason(value)
  return why === undefined ? undefined : `--${name} ${why}`
}

/**
Why a value isn't a whole number from `min` to `max`, worded to follow a
name, such as `must be a whole number from 1 to 16`, or undefined when it
is. With a `unit`, it goes after "number of": `must be a whole number of
bars from 0 to 2`. The settings file words its problems with the same
reason as the flag.
*/
export const wholeNumberReason = (
  value: number,
  min: number,
  max = Infinity,
  unit?: string
): string | undefined => {
  if (Number.isSafeInteger(value) && value >= min && value <= max) {
    return undefined
  }

  const kind =
    unit === undefined ? 'a whole number' : `a whole number of ${unit}`
  return max === Infinity
    ? `must be ${kind} from ${min} up`
    : `must be ${kind} from ${min} to ${max}`
}

export const checkWholeNumber = (
  name: string,
  value: number | undefined,
  min: number,
  max = Infinity
): string | undefined =>
  flagProblem(name, value, (number) => wholeNumberReason(number, min, max))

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
