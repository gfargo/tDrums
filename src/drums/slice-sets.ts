import path from 'node:path'
import {
  listSliceSets,
  readSliceManifest,
  safeName,
  slicesDirectory,
  type SliceSetEntry,
} from '@gfargo/tsoundkit/slices'
import { PADS, type PadId } from './pads.js'
import { loadPadSample, type PadSampleProblem } from './pad-samples.js'
import type { PadSettings } from './sounds.js'
import { SYNTH_RATE } from './synth.js'

export type { SliceSetEntry } from '@gfargo/tsoundkit/slices'

/**
How to make sets, for when there are none.
*/
export const NO_SETS_TEXT =
  'No sample sets yet. Record and cut one with tSampler (npx @gfargo/tsampler), then come back.'

/**
The saved sample sets, with sets of hits (one-shots, made for pads) first,
then instruments; each newest first. `directory` is tSoundKit's shared
slices folder unless given.
*/
export const sliceSets = (
  directory: string = slicesDirectory()
): SliceSetEntry[] => {
  const sets = listSliceSets(directory)
  return [
    ...sets.filter((set) => set.kind === 'hits'),
    ...sets.filter((set) => set.kind !== 'hits'),
  ]
}

/**
A set's slice files, in order, as full paths. Throws with a short reason
when the set can't be read.
*/
export const sliceSetFiles = (folder: string): string[] =>
  readSliceManifest(folder).slices.map((slice) => path.join(folder, slice.file))

/**
How long a set plays at most when it's picked in the list, and how long
the end of a longer one fades over.
*/
export const PREVIEW_SECONDS = 2
export const PREVIEW_FADE_SECONDS = 0.05

/**
What the list of sets plays when a set is picked: its first slice (for an
instrument, one note at its own pitch), cut to PREVIEW_SECONDS with a short
fade so a long slice doesn't drone. Throws with a short reason when the set
or the slice can't be read.
*/
export const setPreview = (
  folder: string,
  load: (file: string) => Float32Array = loadPadSample
): Float32Array => {
  const [file] = sliceSetFiles(folder)
  if (file === undefined) {
    throw new Error('no slices')
  }

  return previewClip(load(file))
}

/**
A sound cut to PREVIEW_SECONDS, fading out over its last
PREVIEW_FADE_SECONDS. A shorter sound is given back as it is.
*/
export const previewClip = (
  sound: Float32Array,
  rate: number = SYNTH_RATE
): Float32Array => {
  const most = Math.round(PREVIEW_SECONDS * rate)
  if (sound.length <= most) {
    return sound
  }

  const clip = sound.slice(0, most)
  const fade = Math.min(most, Math.round(PREVIEW_FADE_SECONDS * rate))
  for (let index = 0; index < fade; index++) {
    clip[most - 1 - index]! *= index / fade
  }

  return clip
}

/**
The set a name stands for: its folder name exactly, then ignoring case,
then as tSampler would have named a folder for it ("Drum Loop" is
`drum-loop`).
*/
export const findSliceSet = (
  name: string,
  sets: readonly SliceSetEntry[]
): SliceSetEntry | undefined => {
  const lower = name.toLowerCase()
  return (
    sets.find((set) => set.name === name) ??
    sets.find((set) => set.name.toLowerCase() === lower) ??
    sets.find((set) => set.name === safeName(name))
  )
}

/**
Which pads a set fills: `Kick to Mid tom`, or just `Kick`.
*/
export const padRange = (slices: number): string => {
  const count = Math.min(slices, PADS.length)
  if (count === 0) {
    return 'no pads'
  }

  const first = PADS[0]!.name
  return count === 1 ? first : `${first} to ${PADS[count - 1]!.name}`
}

export type PadsWithSet = {
  pads: Record<PadId, PadSettings>
  /**
  The pads that took a slice, in order.
  */
  loaded: PadId[]
  /**
  Slices that couldn't be used, so their pads kept their sound.
  */
  problems: PadSampleProblem[]
  /**
  Slices past the last pad, left out.
  */
  leftOver: number
}

/**
Pad settings with a set's slices on the pads as their own samples: slice 1
on the first pad (the kick), slice 2 on the second and so on in pad order.
Pads past the set's last slice, and pads whose slice can't be used, keep
what they had.
*/
export const padsWithSet = (
  pads: Readonly<Record<PadId, PadSettings>>,
  files: readonly string[],
  load: (file: string) => unknown = loadPadSample
): PadsWithSet => {
  const next = { ...pads }
  const loaded: PadId[] = []
  const problems: PadSampleProblem[] = []
  for (const [track, pad] of PADS.entries()) {
    const file = files[track]
    if (file === undefined) {
      break
    }

    try {
      load(file)
    } catch (error) {
      problems.push({ pad: pad.id, file, reason: (error as Error).message })
      continue
    }

    loaded.push(pad.id)
    next[pad.id] = { ...next[pad.id], sample: file }
  }

  return {
    pads: next,
    loaded,
    problems,
    leftOver: Math.max(0, files.length - PADS.length),
  }
}

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? '' : 's'}`

/**
What loading a set did, in one line: `Loaded drum-loop onto 8 pads`, with
any slices left out and why.
*/
export const setLoadedText = (
  name: string,
  { loaded, problems, leftOver }: Omit<PadsWithSet, 'pads'>
): string => {
  const notes: string[] = []
  if (leftOver > 0) {
    notes.push(`${plural(leftOver, 'slice')} past the last pad left out`)
  }

  if (problems.length === 1) {
    const [{ file, reason }] = problems as [PadSampleProblem]
    notes.push(`skipped ${path.basename(file)}: ${reason}`)
  } else if (problems.length > 1) {
    notes.push(`skipped ${plural(problems.length, 'slice')} that can't be used`)
  }

  const head =
    loaded.length === 0
      ? `Couldn't load ${name}: no slice could be used`
      : `Loaded ${name} onto ${plural(loaded.length, 'pad')}`
  return notes.length === 0 ? head : `${head} (${notes.join('; ')})`
}
