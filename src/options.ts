// Checks for numeric command-line flags. Each returns an error message for a
// bad value, or undefined when the value is fine (or not given).

/**
Why a value isn't a whole number from `min` to `max`, worded to follow a
name, such as `needs a whole number from 0 to 2`, or undefined when it is.
The settings file words its problems with the same reason as the flag.
*/
export const wholeNumberReason = (
  value: number,
  min: number,
  max = Infinity
): string | undefined => {
  if (Number.isSafeInteger(value) && value >= min && value <= max) {
    return undefined
  }

  return max === Infinity
    ? `needs a whole number of at least ${min}`
    : `needs a whole number from ${min} to ${max}`
}

export const checkWholeNumber = (
  name: string,
  value: number | undefined,
  min: number,
  max = Infinity
): string | undefined => {
  const reason =
    value === undefined ? undefined : wholeNumberReason(value, min, max)
  return reason === undefined ? undefined : `--${name} ${reason}`
}
