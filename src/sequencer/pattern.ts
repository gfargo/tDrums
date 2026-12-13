/**
Patterns are grids of steps: one row per track, one column per step. A step
holds a level, so the same model works for any one-shot instrument.
*/

export const MAX_STEPS = 64
export const STEPS_PER_BEAT = 4
export const LENGTHS = [8, 12, 16, 24, 32, 48, 64] as const

/**
0 = off, 1 = ghost (soft), 2 = normal, 3 = accent.
*/
export type Level = 0 | 1 | 2 | 3

export type Pattern = {
  readonly length: number
  /**
  `tracks[track][step]`. Every row is `MAX_STEPS` long, so shortening a
  pattern hides steps instead of deleting them.
  */
  readonly tracks: ReadonlyArray<readonly Level[]>
}

const GAINS: Record<Level, number> = { 0: 0, 1: 0.35, 2: 0.7, 3: 1 }

export const levelGain = (level: Level): number => GAINS[level]

export const createPattern = (tracks: number, length = 16): Pattern => ({
  length,
  tracks: Array.from({ length: tracks }, () =>
    Array.from({ length: MAX_STEPS }, (): Level => 0)
  ),
})

export const getStep = (pattern: Pattern, track: number, step: number): Level =>
  pattern.tracks[track]?.[step] ?? 0

export const setStep = (
  pattern: Pattern,
  track: number,
  step: number,
  level: Level
): Pattern => {
  if (
    getStep(pattern, track, step) === level ||
    pattern.tracks[track] === undefined ||
    step < 0 ||
    step >= MAX_STEPS
  ) {
    return pattern
  }

  return {
    ...pattern,
    tracks: pattern.tracks.map((row, index) =>
      index === track ? row.with(step, level) : row
    ),
  }
}

/**
Off becomes normal, anything else becomes off.
*/
export const toggleStep = (
  pattern: Pattern,
  track: number,
  step: number
): Pattern =>
  setStep(pattern, track, step, getStep(pattern, track, step) === 0 ? 2 : 0)

const NEXT_LEVEL: Record<Level, Level> = { 0: 2, 2: 3, 3: 1, 1: 0 }

/**
Off, normal, accent, ghost, off.
*/
export const cycleStep = (
  pattern: Pattern,
  track: number,
  step: number
): Pattern =>
  setStep(pattern, track, step, NEXT_LEVEL[getStep(pattern, track, step)])

export const clearTrack = (pattern: Pattern, track: number): Pattern => ({
  ...pattern,
  tracks: pattern.tracks.map((row, index) =>
    index === track ? row.map((): Level => 0) : row
  ),
})

const replaceRow = (
  pattern: Pattern,
  track: number,
  next: readonly Level[]
): Pattern =>
  next.every((level, step) => level === pattern.tracks[track]![step])
    ? pattern
    : {
        ...pattern,
        tracks: pattern.tracks.map((row, index) =>
          index === track ? next : row
        ),
      }

/**
Move a row's steps by `by` steps (negative: earlier), wrapping round the
pattern's length. Steps past the length stay where they are.
*/
export const shiftTrack = (
  pattern: Pattern,
  track: number,
  by: number
): Pattern => {
  const row = pattern.tracks[track]
  const { length } = pattern
  if (row === undefined || by % length === 0) {
    return pattern
  }

  return replaceRow(
    pattern,
    track,
    row.map((level, step) =>
      step < length ? row[(((step - by) % length) + length) % length]! : level
    )
  )
}

/**
Put a copied row on a track. The copy repeats to fill all of the row, as
lengthening a pattern does, so it fits a pattern of any length.
*/
export const pasteTrack = (
  pattern: Pattern,
  track: number,
  steps: readonly Level[]
): Pattern => {
  const row = pattern.tracks[track]
  if (row === undefined || steps.length === 0) {
    return pattern
  }

  return replaceRow(
    pattern,
    track,
    row.map((_, step) => steps[step % steps.length]!)
  )
}

/**
Which steps of `length` get a hit when `hits` are spread as evenly as they
go (a Euclidean rhythm, starting on the first step): 3 in 8 is `x..x..x.`.
*/
export const euclidean = (hits: number, length: number): boolean[] => {
  const count = Math.max(0, Math.min(length, Math.round(hits)))
  return Array.from(
    { length },
    (_, step) => count > 0 && (step * count) % length < count
  )
}

/**
How many of a row's steps have a hit, within the pattern's length.
*/
export const hitCount = (pattern: Pattern, track: number): number =>
  (pattern.tracks[track] ?? [])
    .slice(0, pattern.length)
    .filter((level) => level > 0).length

/**
Fill a row with `hits` normal hits spread evenly over the pattern's length.
Steps past the length stay where they are.
*/
export const fillEuclidean = (
  pattern: Pattern,
  track: number,
  hits: number
): Pattern => {
  const row = pattern.tracks[track]
  if (row === undefined) {
    return pattern
  }

  const spread = euclidean(hits, pattern.length)
  return replaceRow(
    pattern,
    track,
    row.map((level, step): Level =>
      step < pattern.length ? (spread[step] === true ? 2 : 0) : level
    )
  )
}

export const clearPattern = (pattern: Pattern): Pattern =>
  createPattern(pattern.tracks.length, pattern.length)

export const setLength = (pattern: Pattern, length: number): Pattern => ({
  ...pattern,
  length: Math.max(1, Math.min(MAX_STEPS, Math.round(length))),
})

/**
Repeat the visible steps to fill a longer pattern, so doubling a one-bar
loop gives two identical bars to vary.
*/
export const extendPattern = (pattern: Pattern, length: number): Pattern => {
  const next = Math.max(1, Math.min(MAX_STEPS, Math.round(length)))
  if (next <= pattern.length) {
    return setLength(pattern, next)
  }

  return {
    length: next,
    tracks: pattern.tracks.map((row) =>
      row.map((level, step) =>
        step >= pattern.length && step < next
          ? row[step % pattern.length]!
          : level
      )
    ),
  }
}

export const isEmpty = (pattern: Pattern): boolean =>
  pattern.tracks.every((row) =>
    row.slice(0, pattern.length).every((level) => level === 0)
  )

/**
Build a pattern from rows of text: `x` normal, `X` accent, `o` ghost,
anything else off. Handy for tests and the demo patterns.
*/
export const patternFromText = (
  tracks: number,
  rows: Partial<Record<number, string>>,
  length?: number
): Pattern => {
  const longest = Math.max(
    0,
    ...Object.values(rows).map((row) => row?.replaceAll(' ', '').length ?? 0)
  )
  let pattern = createPattern(tracks, length ?? (longest > 0 ? longest : 16))
  for (const [track, text = ''] of Object.entries(rows)) {
    const steps = text.replaceAll(' ', '')
    for (const [step, char] of [...steps].entries()) {
      const level: Level =
        char === 'X' ? 3 : char === 'x' ? 2 : char === 'o' ? 1 : 0
      pattern = setStep(pattern, Number(track), step, level)
    }
  }

  return pattern
}

/**
Accept a pattern from a saved file, repairing anything malformed.
*/
export const parsePattern = (value: unknown, tracks: number): Pattern => {
  const empty = createPattern(tracks)
  if (typeof value !== 'object' || value === null) {
    return empty
  }

  const raw = value as { length?: unknown; tracks?: unknown }
  const length =
    typeof raw.length === 'number' && raw.length > 0
      ? Math.min(MAX_STEPS, Math.floor(raw.length))
      : 16
  const rows = Array.isArray(raw.tracks) ? raw.tracks : []
  return {
    length,
    tracks: empty.tracks.map((row, track) => {
      const saved: unknown = rows[track]
      if (!Array.isArray(saved)) {
        return row
      }

      return row.map((_, step): Level => {
        const level: unknown = saved[step]
        return [1, 2, 3].includes(level as number) ? (level as Level) : 0
      })
    }),
  }
}
