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
  /**
  `rowLength[track]`: how many steps a row plays before it starts again,
  for rows shorter than the pattern. Undefined for a row that runs the
  whole pattern, and missing when every row does, as in banks saved before
  rows had their own length. A row keeps its length when the pattern gets
  shorter than it, so it comes back when the pattern grows again.
  */
  readonly rowLength?: ReadonlyArray<number | undefined>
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

/**
How many steps a row plays before it starts again: its own length, or the
pattern's when the row has none or the pattern is shorter.
*/
export const rowLength = (pattern: Pattern, track: number): number =>
  Math.min(pattern.length, pattern.rowLength?.[track] ?? pattern.length)

/**
Which of a row's own steps plays on a step of the pattern. A short row
repeats inside the pattern and starts again with it. Steps past the
pattern's end, which don't play, are their own.
*/
export const rowStep = (
  pattern: Pattern,
  track: number,
  step: number
): number => (step < pattern.length ? step % rowLength(pattern, track) : step)

/**
Give a row its own length, from 1 up to the pattern's. A row as long as the
pattern runs the whole pattern, however long it later gets.
*/
export const setRowLength = (
  pattern: Pattern,
  track: number,
  length: number
): Pattern => {
  if (pattern.tracks[track] === undefined) {
    return pattern
  }

  const steps = Math.max(1, Math.min(pattern.length, Math.round(length)))
  const value = steps >= pattern.length ? undefined : steps
  if (pattern.rowLength?.[track] === value) {
    return pattern
  }

  const next = {
    ...pattern,
    rowLength: Array.from({ length: pattern.tracks.length }, (_, index) =>
      index === track ? value : pattern.rowLength?.[index]
    ),
  }
  if (next.rowLength.every((item) => item === undefined)) {
    delete (next as Partial<typeof next>).rowLength
  }

  return next
}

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

/**
One row of a pattern: its levels, chances and ratchets, step by step.
*/
export type Row = {
  readonly steps: readonly Level[]
  readonly chance: readonly Chance[]
  readonly ratchet: readonly number[]
  /**
  The row's own length, when it was shorter than its pattern.
  */
  readonly rowLength?: number
}

/**
A track's whole row, `MAX_STEPS` long, or the first `length` steps of it.
*/
export const getRow = (
  pattern: Pattern,
  track: number,
  length = MAX_STEPS
): Row => {
  const steps = pattern.tracks[track] ?? []
  return {
    steps: Array.from({ length }, (_, step): Level => steps[step] ?? 0),
    chance: Array.from({ length }, (_, step) =>
      getChance(pattern, track, step)
    ),
    ratchet: Array.from({ length }, (_, step) =>
      getRatchet(pattern, track, step)
    ),
  }
}

/**
A chance or ratchet grid with one track's row replaced, or undefined when
every value is back to `fallback`.
*/
const withRow = <T>(
  grid: ReadonlyArray<readonly T[]> | undefined,
  fallback: T,
  { tracks, track, row }: { tracks: number; track: number; row: readonly T[] }
): ReadonlyArray<readonly T[]> | undefined => {
  const full =
    grid ??
    Array.from({ length: tracks }, () =>
      Array.from({ length: MAX_STEPS }, () => fallback)
    )
  const next = full.map((items, index) => (index === track ? row : items))
  return next.every((items) => items.every((item) => item === fallback))
    ? undefined
    : next
}

/**
A track's whole row (`MAX_STEPS` long) replaced, chances and ratchets with
it, or the pattern itself when nothing changes.
*/
const replaceRow = (pattern: Pattern, track: number, next: Row): Pattern => {
  const current = getRow(pattern, track)
  const same = <T>(a: readonly T[], b: readonly T[]) =>
    a.every((item, step) => item === b[step])
  if (
    same(next.steps, current.steps) &&
    same(next.chance, current.chance) &&
    same(next.ratchet, current.ratchet)
  ) {
    return pattern
  }

  const tracks = pattern.tracks.length
  return withGrid(
    withGrid(
      {
        ...pattern,
        tracks: pattern.tracks.map((row, index) =>
          index === track ? next.steps : row
        ),
      },
      'chance',
      withRow(pattern.chance, 100, { tracks, track, row: next.chance })
    ),
    'ratchet',
    withRow(pattern.ratchet, 1, { tracks, track, row: next.ratchet })
  )
}

/**
Move a row's steps by `by` steps (negative: earlier), wrapping round the
row's length, with their chances and ratchets. Steps past the length stay
where they are.
*/
export const shiftTrack = (
  pattern: Pattern,
  track: number,
  by: number
): Pattern => {
  const length = rowLength(pattern, track)
  if (pattern.tracks[track] === undefined || by % length === 0) {
    return pattern
  }

  const row = getRow(pattern, track)
  const move = <T>(items: readonly T[]) =>
    items.map((item, step) =>
      step < length ? items[(((step - by) % length) + length) % length]! : item
    )
  return replaceRow(pattern, track, {
    steps: move(row.steps),
    chance: move(row.chance),
    ratchet: move(row.ratchet),
  })
}

/**
Put a copied row on a track. The copy repeats to fill all of the row, as
lengthening a pattern does, so it fits a pattern of any length. A copy
given as plain levels pastes plain steps. The row takes the copy's own
length when it had one, and runs the whole pattern otherwise.
*/
export const pasteTrack = (
  pattern: Pattern,
  track: number,
  copied: Row | readonly Level[]
): Pattern => {
  const row: Row =
    'steps' in copied
      ? copied
      : {
          steps: copied,
          chance: copied.map((): Chance => 100),
          ratchet: copied.map(() => 1),
        }
  const { length } = row.steps
  if (length === 0 || pattern.tracks[track] === undefined) {
    return pattern
  }

  const repeat = <T>(items: readonly T[], fallback: T) =>
    Array.from(
      { length: MAX_STEPS },
      (_, step) => items[step % length] ?? fallback
    )
  return setRowLength(
    replaceRow(pattern, track, {
      steps: repeat(row.steps, 0),
      chance: repeat<Chance>(row.chance, 100),
      ratchet: repeat(row.ratchet, 1),
    }),
    track,
    row.rowLength ?? MAX_STEPS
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
How many of a row's steps have a hit, within the row's length.
*/
export const hitCount = (pattern: Pattern, track: number): number =>
  (pattern.tracks[track] ?? [])
    .slice(0, rowLength(pattern, track))
    .filter((level) => level > 0).length

/**
Fill a row with `hits` normal hits spread evenly over the row's length, as
plain steps: every step within the length loses its chance and ratchet.
Steps past the length stay where they are.
*/
export const fillEuclidean = (
  pattern: Pattern,
  track: number,
  hits: number
): Pattern => {
  if (pattern.tracks[track] === undefined) {
    return pattern
  }

  const length = rowLength(pattern, track)
  const spread = euclidean(hits, length)
  const row = getRow(pattern, track)
  return replaceRow(pattern, track, {
    steps: row.steps.map((level, step): Level =>
      step < length ? (spread[step] === true ? 2 : 0) : level
    ),
    chance: row.chance.map((chance, step): Chance =>
      step < length ? 100 : chance
    ),
    ratchet: row.ratchet.map((ratchet, step) => (step < length ? 1 : ratchet)),
  })
}

/**
Every step off. Rows keep their lengths, as the pattern keeps its own.
*/
export const clearPattern = (pattern: Pattern): Pattern => {
  const empty = createPattern(pattern.tracks.length, pattern.length)
  return pattern.rowLength ? { ...empty, rowLength: pattern.rowLength } : empty
}

export const setLength = (pattern: Pattern, length: number): Pattern => ({
  ...pattern,
  length: Math.max(1, Math.min(MAX_STEPS, Math.round(length))),
})

/**
Repeat the visible steps to fill a longer pattern, so doubling a one-bar
loop gives two identical bars to vary. Rows with their own length keep it,
and keep repeating inside the longer pattern. A row longer than the pattern
it was shortened to keeps the steps it hid.
*/
export const extendPattern = (pattern: Pattern, length: number): Pattern => {
  const next = Math.max(1, Math.min(MAX_STEPS, Math.round(length)))
  if (next <= pattern.length) {
    return setLength(pattern, next)
  }

  const repeat = <T>(row: readonly T[], track: number) => {
    const own = Math.max(pattern.length, pattern.rowLength?.[track] ?? 0)
    return row.map((item, step) =>
      step >= own && step < next ? row[step % pattern.length]! : item
    )
  }

  return {
    length: next,
    tracks: pattern.tracks.map((row, track) => repeat(row, track)),
    ...(pattern.chance && {
      chance: pattern.chance.map((row, track) => repeat(row, track)),
    }),
    ...(pattern.ratchet && {
      ratchet: pattern.ratchet.map((row, track) => repeat(row, track)),
    }),
    ...(pattern.rowLength && { rowLength: pattern.rowLength }),
  }
}

/**
The next empty pattern after `from`, round to the first again, or undefined
when every one has something in it.
*/
export const nextEmpty = (
  empty: readonly boolean[],
  from: number
): number | undefined => {
  for (let step = 1; step < empty.length; step++) {
    const slot = (from + step) % empty.length
    if (empty[slot] === true) {
      return slot
    }
  }

  return undefined
}

export const isEmpty = (pattern: Pattern): boolean =>
  pattern.tracks.every((row, track) =>
    row.slice(0, rowLength(pattern, track)).every((level) => level === 0)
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
    rowLength?: unknown
  }
  // A whole number of steps; anything else, such as 0.5, gets the default.
  const length =
    Number.isSafeInteger(raw.length) && (raw.length as number) >= 1
      ? Math.min(MAX_STEPS, raw.length as number)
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

  // Banks saved before rows had their own length run every row the whole
  // pattern. A saved length may be longer than the pattern now is.
  const savedLengths: unknown[] = Array.isArray(raw.rowLength)
    ? raw.rowLength
    : []
  const lengths = Array.from({ length: tracks }, (_, track) => {
    const saved = savedLengths[track]
    return Number.isSafeInteger(saved) &&
      (saved as number) >= 1 &&
      (saved as number) < MAX_STEPS
      ? (saved as number)
      : undefined
  })
  return lengths.some((item) => item !== undefined)
    ? { ...pattern, rowLength: lengths }
    : pattern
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
