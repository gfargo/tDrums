import fs from 'node:fs'
import path from 'node:path'
import type { AudioWorker } from '@gfargo/tsoundkit/worker'
import { PADS, type PadId } from './pads.js'
import { loadSample, type PadSettings, type SoundSet } from './sounds.js'

/**
How many files, sounds or reasons they can't be used, are kept in memory:
one for each pad, so a whole set on the pads is read once. Pads keep their
own sounds; this only makes stepping back and forth quick.
*/
export const SAMPLE_CACHE_SIZE = PADS.length

const cache = new Map<
  string,
  { stamp: string; sound: Float32Array } | { stamp: string; reason: string }
>()

const remember = (
  file: string,
  entry:
    { stamp: string; sound: Float32Array } | { stamp: string; reason: string }
) => {
  cache.delete(file)
  cache.set(file, entry)
  for (const old of cache.keys()) {
    if (cache.size <= SAMPLE_CACHE_SIZE) {
      break
    }

    cache.delete(old)
  }
}

/**
A WAV file made ready for a pad: mixed to mono, at tDrums's rate, with soft
edges. The last few files are kept while unchanged, so stepping back to one
is instant, and so is passing over one that can't be used. Throws with a
short reason when the file can't be used.
*/
export const loadPadSample = (file: string): Float32Array => {
  let stats: fs.Stats
  try {
    stats = fs.statSync(file)
  } catch {
    throw new Error('not found')
  }

  if (!stats.isFile()) {
    throw new Error('not a file')
  }

  const stamp = `${stats.size}:${stats.mtimeMs}`
  const cached = cache.get(file)
  if (cached?.stamp === stamp) {
    remember(file, cached)
    if ('reason' in cached) {
      throw new Error(cached.reason)
    }

    return cached.sound
  }

  let sound: Float32Array
  try {
    sound = loadSample(file)
  } catch (error) {
    const reason = (error as Error).message
    remember(file, { stamp, reason })
    throw error
  }

  remember(file, { stamp, sound })
  return sound
}

/**
What reads pad samples off the main thread: tSoundKit's audio worker.
*/
export type SampleWorker = Pick<AudioWorker, 'run'>

const stampOf = (file: string): string | undefined => {
  try {
    const stats = fs.statSync(file)
    return stats.isFile() ? `${stats.size}:${stats.mtimeMs}` : undefined
  } catch {
    return undefined
  }
}

/**
Read `files` on the worker into the cache `loadPadSample` reads from, so
loading them next costs nothing and the beat never waits on a decode. Files
already kept, missing or not files are left to `loadPadSample`, which says
why. Resolves false when it was cancelled or the worker couldn't read them;
`loadPadSample` then reads them itself.
*/
export const preloadPadSamples = async (
  files: readonly string[],
  worker: SampleWorker,
  signal?: AbortSignal
): Promise<boolean> => {
  const wanted: Array<{ file: string; stamp: string }> = []
  for (const file of new Set(files)) {
    const stamp = stampOf(file)
    if (stamp !== undefined && cache.get(file)?.stamp !== stamp) {
      wanted.push({ file, stamp })
    }
  }

  if (wanted.length === 0) {
    return true
  }

  const result = await worker.run(
    'loadDrumSamples',
    { files: wanted.map(({ file }) => file) },
    signal === undefined ? {} : { signal }
  )
  if (!result.ok) {
    return false
  }

  for (const [index, load] of result.value.entries()) {
    const { file, stamp } = wanted[index]!
    // Changed while it was read: read it again when it's asked for.
    if (stampOf(file) !== stamp) {
      continue
    }

    remember(
      file,
      'sound' in load
        ? { stamp, sound: load.sound }
        : { stamp, reason: load.error }
    )
  }

  return true
}

/**
Whether `file` is kept, as it is now, so `loadPadSample` won't read it.
*/
export const isPadSampleKept = (file: string): boolean => {
  const stamp = stampOf(file)
  return stamp !== undefined && cache.get(file)?.stamp === stamp
}

/**
Why a file can't be used on a pad, or undefined when it can. A usable
file is kept in memory, so giving it to a pad next costs nothing.
*/
export const unusableReason = (file: string): string | undefined => {
  try {
    loadPadSample(file)
    return undefined
  } catch (error) {
    return (error as Error).message
  }
}

/**
The WAV files in a folder, sorted by name, as full paths. Hidden files and
folders are left out; an unreadable folder has none.
*/
export const listWavs = (directory: string): string[] => {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true })
  } catch {
    return []
  }

  return entries
    .filter(
      (entry) =>
        !entry.name.startsWith('.') &&
        entry.name.toLowerCase().endsWith('.wav') &&
        (entry.isFile() || entry.isSymbolicLink())
    )
    .map((entry) => entry.name)
    .toSorted((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
    )
    .map((name) => path.join(directory, name))
}

/**
What a pad can play, in the order `,` and `.` step through them: the kit's
own sound (undefined) first, then the folder's WAV files. A sample the pad
already has from another folder comes right after the kit's sound.
*/
export const sampleChoices = (
  files: readonly string[],
  current: string | undefined
): Array<string | undefined> =>
  current === undefined || files.includes(current)
    ? [undefined, ...files]
    : [undefined, current, ...files]

export type PadSampleProblem = { pad: PadId; file: string; reason: string }

/**
A sound set with each pad's own sample in place of its sound. Pads whose
sample can't be loaded keep the set's sound, and are listed.
*/
export const withPadSamples = (
  set: SoundSet,
  pads: Readonly<Record<PadId, PadSettings>>,
  load: (file: string) => Float32Array = loadPadSample
): { set: SoundSet; problems: PadSampleProblem[] } => {
  const problems: PadSampleProblem[] = []
  const sounds = { ...set.sounds }
  for (const pad of PADS) {
    const file = pads[pad.id].sample
    if (file === undefined) {
      continue
    }

    try {
      sounds[pad.id] = load(file)
    } catch (error) {
      problems.push({ pad: pad.id, file, reason: (error as Error).message })
    }
  }

  return { set: { ...set, sounds }, problems }
}

/**
One line about samples that couldn't be loaded.
*/
export const sampleProblemText = (
  problems: Iterable<PadSampleProblem>
): string =>
  `Using the kit's sound for ${Array.from(
    problems,
    ({ pad, file, reason }) =>
      `${PADS.find((each) => each.id === pad)!.name} (${path.basename(file)}: ${reason})`
  ).join(', ')}`
