import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import path from 'node:path'
import { fadeEdges } from '@gfargo/tsoundkit/dsp'
import { decodeWav, resample } from '@gfargo/tsoundkit/wav'
import { PADS, type PadId } from './pads.js'
import type { PadSettings, SoundSet } from './sounds.js'
import { SYNTH_RATE } from './synth.js'

/**
The longest sample a pad takes, in seconds: a drum hit, not a song.
*/
export const MAX_SAMPLE_SECONDS = 20

/**
Bigger files aren't read at all.
*/
const MAX_FILE_BYTES = 64 * 1024 * 1024

/**
How many files, sounds or reasons they can't be used, are kept in memory.
Pads keep their own sounds; this only makes stepping back and forth quick.
*/
export const SAMPLE_CACHE_SIZE = 8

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
How long a WAV file plays, in seconds, from its header alone, so a long
file is turned down without reading all of it. Undefined when the header
doesn't say; decoding then has the last word.
*/
export const wavSeconds = (file: string): number | undefined => {
  const fd = fs.openSync(file, 'r')
  try {
    const head = Buffer.alloc(16)
    const read = (at: number, length: number) =>
      fs.readSync(fd, head, 0, length, at) === length
    if (
      !read(0, 12) ||
      head.toString('latin1', 0, 4) !== 'RIFF' ||
      head.toString('latin1', 8, 12) !== 'WAVE'
    ) {
      throw new Error('not a WAV file')
    }

    const { size } = fs.fstatSync(fd)
    let bytesPerSecond: number | undefined
    let offset = 12
    while (offset + 8 <= size && read(offset, 8)) {
      const id = head.toString('latin1', 0, 4)
      const length = head.readUInt32LE(4)
      const body = offset + 8
      if (id === 'fmt ' && read(body, 16)) {
        const channels = head.readUInt16LE(2)
        const rate = head.readUInt32LE(4)
        const bits = head.readUInt16LE(14)
        bytesPerSecond = rate * channels * Math.ceil(bits / 8)
      } else if (id === 'data') {
        // A file cut short holds less than its header says.
        const bytes = Math.min(length, size - body)
        return bytesPerSecond === undefined || bytesPerSecond === 0
          ? undefined
          : bytes / bytesPerSecond
      }

      offset = body + length + (length % 2)
    }

    return undefined
  } finally {
    fs.closeSync(fd)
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

  if (stats.size > MAX_FILE_BYTES) {
    throw new Error('too big for a pad')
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
    sound = decodePadSample(file)
  } catch (error) {
    const reason = (error as Error).message
    remember(file, { stamp, reason })
    throw error
  }

  remember(file, { stamp, sound })
  return sound
}

const tooLong = `longer than ${MAX_SAMPLE_SECONDS} seconds`

const decodePadSample = (file: string): Float32Array => {
  if ((wavSeconds(file) ?? 0) > MAX_SAMPLE_SECONDS) {
    throw new Error(tooLong)
  }

  const wav = decodeWav(fs.readFileSync(file))
  if (wav.data.length / wav.sampleRate > MAX_SAMPLE_SECONDS) {
    throw new Error(tooLong)
  }

  return fadeEdges(
    resample(wav.data, wav.sampleRate, SYNTH_RATE),
    SYNTH_RATE,
    0.0005,
    0.005
  )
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
