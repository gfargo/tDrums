// Checks for numeric command-line flags. Each returns an error message for a
// bad value, or undefined when the value is fine (or not given).

export const checkWholeNumber = (
  name: string,
  value: number | undefined,
  min: number,
  max = Infinity
): string | undefined => {
  if (value === undefined) {
    return undefined
  }

  if (!Number.isSafeInteger(value) || value < min || value > max) {
    const range =
      max === Infinity
        ? `a whole number of at least ${min}`
        : `a whole number from ${min} to ${max}`
    return `--${name} needs ${range}`
  }

  return undefined
}

export const checkSeconds = (
  name: string,
  value: number | undefined
): string | undefined => {
  if (value === undefined) {
    return undefined
  }

  if (!Number.isFinite(value) || value < 0) {
    return `--${name} needs a number of seconds, 0 or more`
  }

  return undefined
}
