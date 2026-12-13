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

const cache = new Map<string, { stamp: string; sound: Float32Array }>()

/**
A WAV file made ready for a pad: mixed to mono, at tDrums's rate, with soft
edges. Kept while the file is unchanged, so stepping back to it is instant.
Throws with a short reason when the file can't be used.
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
    return cached.sound
  }

  const wav = decodeWav(fs.readFileSync(file))
  if (wav.data.length / wav.sampleRate > MAX_SAMPLE_SECONDS) {
    throw new Error(`longer than ${MAX_SAMPLE_SECONDS} seconds`)
  }

  const sound = fadeEdges(
    resample(wav.data, wav.sampleRate, SYNTH_RATE),
    SYNTH_RATE,
    0.0005,
    0.005
  )
  cache.set(file, { stamp, sound })
  return sound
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
