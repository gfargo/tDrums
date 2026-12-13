import fs from 'node:fs'
import path from 'node:path'
import { fadeEdges, noise } from '@gfargo/tsoundkit/dsp'
import {
  decodeWav,
  resample,
  resampledLength,
  resampleInto,
} from '@gfargo/tsoundkit/wav'
import { KITS, type Kit } from './kits.js'
import { PADS, type PadId } from './pads.js'
import { SYNTH_RATE, synthesize } from './synth.js'

export type SoundSet = {
  name: string
  sounds: Record<PadId, Float32Array>
}

export type PadSettings = {
  /**
  0 to 1.5, on top of the pad's own mix level.
  */
  level: number
  /**
  -1 (left) to 1 (right).
  */
  pan: number
  /**
  Semitones, -12 to 12.
  */
  tune: number
  /**
  How much of the sound's tail to keep, 0.1 to 1.
  */
  decay: number
  mute: boolean
  /**
  A WAV file the pad plays in place of the kit's sound (a full path).
  */
  sample?: string
}

export const defaultPadSettings = (id: PadId): PadSettings => {
  const pad = PADS.find((candidate) => candidate.id === id)!
  return { level: 1, pan: pad.pan, tune: 0, decay: 1, mute: false }
}

const kitCache = new Map<string, SoundSet>()

/**
Synthesize every pad of a kit (cached, since it takes a moment).
*/
export const kitSounds = (kit: Kit): SoundSet => {
  const cached = kitCache.get(kit.name)
  if (cached) {
    return cached
  }

  const sounds = Object.fromEntries(
    PADS.map((pad, index) => [
      pad.id,
      synthesize(kit.voices[pad.id], kit.character, index + 1),
    ])
  ) as Record<PadId, Float32Array>

  const set = { name: kit.name, sounds }
  kitCache.set(kit.name, set)
  return set
}

export const cachedKitSounds = (name: string): SoundSet | undefined =>
  kitCache.get(name)

/**
Keep sounds synthesized elsewhere (a worker thread).
*/
export const storeKitSounds = (set: SoundSet): SoundSet => {
  const existing = kitCache.get(set.name)
  if (existing) {
    return existing
  }

  kitCache.set(set.name, set)
  return set
}

const canonical = (name: string) =>
  name.toLowerCase().replaceAll(/[^\da-z]/gv, '')

export type LoadedSamples = {
  set: SoundSet
  /**
  Pads that got a sample; the rest use the fallback kit.
  */
  found: PadId[]
  problems: string[]
}

/**
Use the user's own WAV files: `kick.wav`, `snare.wav`, `hat.wav` and so on
(see each pad's aliases). Pads without a file keep the fallback kit's sound.
*/
export const loadSampleDirectory = (
  directory: string,
  fallback: Kit = KITS[0]!
): LoadedSamples => {
  const problems: string[] = []
  const sounds = { ...kitSounds(fallback).sounds }
  const found: PadId[] = []
  let files: string[] = []
  try {
    files = fs
      .readdirSync(directory)
      .filter((file) => file.toLowerCase().endsWith('.wav'))
  } catch (error) {
    problems.push(`Can't read ${directory}: ${(error as Error).message}`)
  }

  const byName = new Map(
    files.map((file) => [canonical(path.parse(file).name), file])
  )
  for (const pad of PADS) {
    const file = pad.aliases
      .map((alias) => byName.get(alias))
      .find((match) => match !== undefined)
    if (file === undefined) {
      continue
    }

    try {
      const wav = decodeWav(fs.readFileSync(path.join(directory, file)))
      sounds[pad.id] = fadeEdges(
        resample(wav.data, wav.sampleRate, SYNTH_RATE),
        SYNTH_RATE,
        0.0005,
        0.005
      )
      found.push(pad.id)
    } catch (error) {
      problems.push(`${file}: ${(error as Error).message}`)
    }
  }

  return {
    set: { name: `Samples (${path.basename(directory)})`, sounds },
    found,
    problems,
  }
}

/**
A sound shifted by `tune` semitones. Tuning resamples, like a sampler does,
so it works the same on synthesized sounds and on the user's samples.
*/
export const tuneSound = (sound: Float32Array, tune: number): Float32Array =>
  tune === 0
    ? sound
    : resample(sound, SYNTH_RATE * 2 ** (tune / 12), SYNTH_RATE)

/**
Tuned sounds up to this many samples are made at once: a few milliseconds
of work. Longer ones, like a cymbal, are made a slice at a time.
*/
const AT_ONCE = Math.round(SYNTH_RATE * 0.25)

/**
Samples made per slice: well under a millisecond of work, so the player is
fed in between.
*/
const SLICE = 8192

/**
Lets a slice of work run later, after whatever is waiting (such as feeding
the player).
*/
export type Later = (step: () => void) => void

/**
Remembers tuned sounds, so going back to a tune, or changing a tuned pad's
decay, doesn't resample again. A long sound is tuned a slice at a time:
done in one go, a cymbal takes tens of milliseconds on the same thread that
feeds the player, which can run it dry.
*/
export class TunedSounds {
  private readonly tuned = new WeakMap<
    Float32Array,
    Map<number, Float32Array>
  >()

  private readonly pending = new WeakMap<
    Float32Array,
    Map<number, Array<() => void>>
  >()

  /**
  The tuned sound, made now if need be.
  */
  get(sound: Float32Array, tune: number): Float32Array {
    const byTune = this.byTune(sound)
    let result = byTune.get(tune)
    if (!result) {
      result = tuneSound(sound, tune)
      byTune.set(tune, result)
    }

    return result
  }

  /**
  The tuned sound if it is made or quick to make, otherwise undefined.
  */
  ready(sound: Float32Array, tune: number): Float32Array | undefined {
    const made = this.byTune(sound).get(tune)
    if (made) {
      return made
    }

    return tune === 0 || tuneLength(sound, tune) <= AT_ONCE
      ? this.get(sound, tune)
      : undefined
  }

  /**
  Make the tuned sound a slice at a time, then call `done`. Asking again
  while it is being made waits for the same work.
  */
  make(sound: Float32Array, tune: number, later: Later, done: () => void) {
    if (this.byTune(sound).has(tune)) {
      done()
      return
    }

    let waiting = this.pending.get(sound)
    if (!waiting) {
      waiting = new Map()
      this.pending.set(sound, waiting)
    }

    const callbacks = waiting.get(tune)
    if (callbacks) {
      callbacks.push(done)
      return
    }

    waiting.set(tune, [done])
    const from = SYNTH_RATE * 2 ** (tune / 12)
    const result = new Float32Array(tuneLength(sound, tune))
    let start = 0
    const step = () => {
      const end = Math.min(result.length, start + SLICE)
      resampleInto(sound, from, SYNTH_RATE, result, start, end)
      start = end
      if (start < result.length) {
        later(step)
        return
      }

      this.byTune(sound).set(tune, result)
      const finished = waiting.get(tune) ?? []
      waiting.delete(tune)
      for (const callback of finished) {
        callback()
      }
    }

    later(step)
  }

  private byTune(sound: Float32Array): Map<number, Float32Array> {
    let byTune = this.tuned.get(sound)
    if (!byTune) {
      byTune = new Map()
      this.tuned.set(sound, byTune)
    }

    return byTune
  }
}

const tuneLength = (sound: Float32Array, tune: number): number =>
  tune === 0 || sound.length === 0
    ? sound.length
    : resampledLength(sound.length, SYNTH_RATE * 2 ** (tune / 12), SYNTH_RATE)

/**
Apply a pad's tune and decay to its sound.
*/
export const shapeSound = (
  sound: Float32Array,
  settings: Pick<PadSettings, 'tune' | 'decay'>,
  tuned?: TunedSounds
): Float32Array => {
  const pitched = tuned
    ? tuned.get(sound, settings.tune)
    : tuneSound(sound, settings.tune)
  const decay = Math.max(0.05, Math.min(1, settings.decay))
  if (decay >= 1) {
    // A copy, so nothing that holds the result can change the original.
    return Float32Array.from(pitched)
  }

  const length = Math.max(64, Math.round(pitched.length * decay))
  const cut = pitched.slice(0, length)
  // Fade the last 40% out smoothly instead of chopping the tail.
  const fadeStart = Math.floor(length * 0.6)
  for (let index = fadeStart; index < length; index++) {
    const progress = (index - fadeStart) / (length - fadeStart)
    cut[index]! *= Math.cos((progress * Math.PI) / 2) ** 2
  }

  return cut
}

/**
Two short clicks for the metronome: high for the bar, low for the beats.
*/
export const metronomeSounds = (): {
  high: Float32Array
  low: Float32Array
} => {
  const click = (frequency: number) => {
    const length = Math.round(SYNTH_RATE * 0.03)
    const out = new Float32Array(length)
    const random = noise(7)
    for (let index = 0; index < length; index++) {
      const t = index / SYNTH_RATE
      out[index] =
        Math.exp(-t / 0.006) *
        (0.8 * Math.sin(2 * Math.PI * frequency * t) + 0.1 * random())
    }

    return fadeEdges(out, SYNTH_RATE, 0.0005, 0.003)
  }

  return { high: click(2000), low: click(1400) }
}
