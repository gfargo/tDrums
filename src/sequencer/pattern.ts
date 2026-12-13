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

/**
How often a step plays, in percent.
*/
export type Chance = 100 | 75 | 50 | 25
export const CHANCES: readonly Chance[] = [100, 75, 50, 25]

/**
How many quick hits a step plays, spread evenly through the step.
*/
export const MAX_RATCHET = 4

export type Pattern = {
  readonly length: number
  /**
  `tracks[track][step]`. Every row is `MAX_STEPS` long, so shortening a
  pattern hides steps instead of deleting them.
  */
  readonly tracks: ReadonlyArray<readonly Level[]>
  /**
  `chance[track][step]`, shaped like `tracks`. Missing when every step
  always plays, as in banks saved before there were chances.
  */
  readonly chance?: ReadonlyArray<readonly Chance[]>
  /**
  `ratchet[track][step]`, 1 to `MAX_RATCHET`. Missing when every step plays
  once.
  */
  readonly ratchet?: ReadonlyArray<readonly number[]>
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

  const changed = {
    ...pattern,
    tracks: pattern.tracks.map((row, index) =>
      index === track ? row.with(step, level) : row
    ),
  }
  // A step switched off forgets its chance and ratchet.
  return level === 0
    ? setRatchet(setChance(changed, track, step, 100), track, step, 1)
    : changed
}

/**
How often a step plays, in percent.
*/
export const getChance = (
  pattern: Pattern,
  track: number,
  step: number
): Chance => pattern.chance?.[track]?.[step] ?? 100

/**
How many hits a step plays.
*/
export const getRatchet = (
  pattern: Pattern,
  track: number,
  step: number
): number => pattern.ratchet?.[track]?.[step] ?? 1

/**
A grid like `tracks` with one value changed, or undefined when every value
is back to `fallback`.
*/
const withValue = <T>(
  grid: ReadonlyArray<readonly T[]> | undefined,
  fallback: T,
  {
    tracks,
    track,
    step,
    value,
  }: { tracks: number; track: number; step: number; value: T }
): ReadonlyArray<readonly T[]> | undefined => {
  const full =
    grid ??
    Array.from({ length: tracks }, () =>
      Array.from({ length: MAX_STEPS }, () => fallback)
    )
  const next = full.map((row, index) =>
    index === track ? row.with(step, value) : row
  )
  return next.every((row) => row.every((item) => item === fallback))
    ? undefined
    : next
}

/**
The pattern with its chance or ratchet grid replaced, or dropped when
undefined.
*/
const withGrid = (
  pattern: Pattern,
  key: 'chance' | 'ratchet',
  grid: ReadonlyArray<readonly number[]> | undefined
): Pattern => {
  const { chance, ratchet, ...rest } = pattern
  const kept = key === 'chance' ? { ratchet } : { chance }
  const next = { ...rest, ...kept, [key]: grid }
  if (next.chance === undefined) {
    delete next.chance
  }

  if (next.ratchet === undefined) {
    delete next.ratchet
  }

  return next
}

export const setChance = (
  pattern: Pattern,
  track: number,
  step: number,
  chance: Chance
): Pattern => {
  if (
    getChance(pattern, track, step) === chance ||
    pattern.tracks[track] === undefined ||
    step < 0 ||
    step >= MAX_STEPS
  ) {
    return pattern
  }

  return withGrid(
    pattern,
    'chance',
    withValue(pattern.chance, 100, {
      tracks: pattern.tracks.length,
      track,
      step,
      value: chance,
    })
  )
}

export const setRatchet = (
  pattern: Pattern,
  track: number,
  step: number,
  ratchet: number
): Pattern => {
  const count = Math.max(1, Math.min(MAX_RATCHET, Math.round(ratchet)))
  if (
    getRatchet(pattern, track, step) === count ||
    pattern.tracks[track] === undefined ||
    step < 0 ||
    step >= MAX_STEPS
  ) {
    return pattern
  }

  return withGrid(
    pattern,
    'ratchet',
    withValue(pattern.ratchet, 1, {
      tracks: pattern.tracks.length,
      track,
      step,
      value: count,
    })
  )
}

/**
100, 75, 50, 25 % and round again (`direction` -1 goes the other way). A
step that's off is switched on first, as it would get no say otherwise.
*/
export const cycleChance = (
  pattern: Pattern,
  track: number,
  step: number,
  direction: 1 | -1 = 1
): Pattern => {
  const on =
    getStep(pattern, track, step) === 0
      ? setStep(pattern, track, step, 2)
      : pattern
  const index = CHANCES.indexOf(getChance(on, track, step))
  const next = CHANCES[(index + direction + CHANCES.length) % CHANCES.length]!
  return setChance(on, track, step, next)
}

/**
1, 2, 3, 4 hits and round again (`direction` -1 goes the other way),
switching an off step on first.
*/
export const cycleRatchet = (
  pattern: Pattern,
  track: number,
  step: number,
  direction: 1 | -1 = 1
): Pattern => {
  const on =
    getStep(pattern, track, step) === 0
      ? setStep(pattern, track, step, 2)
      : pattern
  const count = getRatchet(on, track, step)
  const next = ((count - 1 + direction + MAX_RATCHET) % MAX_RATCHET) + 1
  return setRatchet(on, track, step, next)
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

export const clearTrack = (pattern: Pattern, track: number): Pattern => {
  const clearRow = <T>(
    grid: ReadonlyArray<readonly T[]> | undefined,
    fallback: T
  ) => {
    const next = grid?.map((row, index) =>
      index === track ? row.map(() => fallback) : row
    )
    return next?.every((row) => row.every((item) => item === fallback))
      ? undefined
      : next
  }

  const cleared = withGrid(
    withGrid(pattern, 'chance', clearRow(pattern.chance, 100)),
    'ratchet',
    clearRow(pattern.ratchet, 1)
  )
  return {
    ...cleared,
    tracks: pattern.tracks.map((row, index) =>
      index === track ? row.map((): Level => 0) : row
    ),
  }
}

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

  const repeat = <T>(row: readonly T[]) =>
    row.map((item, step) =>
      step >= pattern.length && step < next ? row[step % pattern.length]! : item
    )
  return {
    length: next,
    tracks: pattern.tracks.map((row) => repeat(row)),
    ...(pattern.chance && { chance: pattern.chance.map((row) => repeat(row)) }),
    ...(pattern.ratchet && {
      ratchet: pattern.ratchet.map((row) => repeat(row)),
    }),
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

  const raw = value as {
    length?: unknown
    tracks?: unknown
    chance?: unknown
    ratchet?: unknown
  }
  const length =
    typeof raw.length === 'number' && raw.length > 0
      ? Math.min(MAX_STEPS, Math.floor(raw.length))
      : 16
  const tracksRead =
    readGrid(raw.tracks, tracks, 0, (item): Level =>
      [1, 2, 3].includes(item as number) ? (item as Level) : 0
    ) ?? empty.tracks
  let pattern: Pattern = { length, tracks: tracksRead }
  // Banks saved before chances and ratchets have neither.
  const chance = readGrid(raw.chance, tracks, 100, (item): Chance =>
    CHANCES.includes(item as Chance) ? (item as Chance) : 100
  )
  const ratchet = readGrid(raw.ratchet, tracks, 1, (item) =>
    Number.isSafeInteger(item) && (item as number) >= 1
      ? Math.min(MAX_RATCHET, item as number)
      : 1
  )
  // Only steps that are on keep a chance or a ratchet.
  for (const [track, row] of tracksRead.entries()) {
    for (const [step, level] of row.entries()) {
      if (level === 0) {
        continue
      }

      pattern = setChance(pattern, track, step, chance?.[track]?.[step] ?? 100)
      pattern = setRatchet(pattern, track, step, ratchet?.[track]?.[step] ?? 1)
    }
  }

  return pattern
}

/**
A saved grid of per-step values, `tracks` rows of `MAX_STEPS`, with missing
or bad values read as `fallback`. Undefined when nothing was saved.
*/
const readGrid = <T>(
  value: unknown,
  tracks: number,
  fallback: T,
  read: (value: unknown) => T
): T[][] | undefined => {
  if (!Array.isArray(value)) {
    return undefined
  }

  return Array.from({ length: tracks }, (_row, track) => {
    const saved: unknown = value[track]
    return Array.from({ length: MAX_STEPS }, (_item, step) =>
      Array.isArray(saved) && step < saved.length ? read(saved[step]) : fallback
    )
  })
}
