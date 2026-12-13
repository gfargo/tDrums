import { Limiter } from '@gfargo/tsoundkit/dsp'
import {
  DEFAULT_TICKS_PER_BEAT as TICKS_PER_BEAT,
  DRUM_CHANNEL,
  encodeMidi,
  type MidiNote,
} from '@gfargo/tsoundkit/midi'
import { encodeWav } from '@gfargo/tsoundkit/wav'
import type { Bank } from './bank.js'
import { CHANNELS, Mixer } from './audio/mixer.js'
import { PADS } from './drums/pads.js'
import { shapeSound, type SoundSet } from './drums/sounds.js'
import { hitsAt, ratchetOffsets, seededRandom, type Hit } from './hits.js'
import { STEPS_PER_BEAT, type Level } from './sequencer/pattern.js'
import { Transport } from './sequencer/transport.js'
import { SYNTH_RATE } from './drums/synth.js'

const MIDI_VELOCITY: Record<Level, number> = { 0: 0, 1: 45, 2: 92, 3: 124 }

/**
Which hits an export plays on each step, `loops` times through. Steps with
a chance under 100 % are decided by a seeded random stream, so the same
pattern always exports the same hits, and the WAV and MIDI files of one
export agree.
*/
export const exportedHits = (
  bank: Bank,
  patternIndex = bank.current,
  loops = 1,
  seed = 1
): Hit[][] => {
  const pattern = bank.patterns[patternIndex]!
  const random = seededRandom(seed)
  return Array.from({ length: pattern.length * loops }, (_, index) =>
    hitsAt(bank, patternIndex, index % pattern.length, random)
  )
}

/**
Render a pattern to stereo audio, `loops` times through, plus the tail of
the last hits.
*/
export const renderPattern = (
  bank: Bank,
  sounds: SoundSet,
  patternIndex = bank.current,
  loops = 1
): Float32Array => {
  const pattern = bank.patterns[patternIndex]!
  const mixer = new Mixer(SYNTH_RATE)
  const shaped = PADS.map((pad) =>
    shapeSound(sounds.sounds[pad.id], bank.pads[pad.id])
  )
  const transport = new Transport({
    clock: () => 0,
    tempo: bank.tempo,
    swing: bank.swing,
    onStep() {
      // Only used for its timing maths.
    },
  })
  const steps = pattern.length * loops
  const stepTime = (index: number) =>
    index * transport.stepDuration + transport.swingOffset(index)
  let tail = 0
  for (const [index, hits] of exportedHits(
    bank,
    patternIndex,
    loops
  ).entries()) {
    const time = stepTime(index)
    const span = stepTime(index + 1) - time
    for (const hit of hits) {
      const sound = shaped[hit.track]!
      for (const offset of ratchetOffsets(hit)) {
        const start = (time + offset * span) * SYNTH_RATE
        mixer.play(sound, start, {
          gain: hit.gain,
          pan: hit.pan,
          chokeGroup: hit.chokeGroup,
        })
        tail = Math.max(tail, start + sound.length)
      }
    }
  }

  const loopEnd = Math.round(steps * transport.stepDuration * SYNTH_RATE)
  const frames = Math.max(loopEnd, Math.ceil(tail))
  // Limit as playback does, and drop the limiter's look-ahead from the start
  // so the first hit is still on frame 0.
  const limiter = new Limiter({ sampleRate: SYNTH_RATE, channels: CHANNELS })
  const delay = limiter.latency * CHANNELS
  return limiter.process(mixer.render(frames + limiter.latency)).slice(delay)
}

export const patternToWav = (
  bank: Bank,
  sounds: SoundSet,
  patternIndex = bank.current,
  loops = 1
) =>
  encodeWav(
    renderPattern(bank, sounds, patternIndex, loops),
    SYNTH_RATE,
    CHANNELS
  )

/**
The pattern as General MIDI drum notes on channel 10, with swing.
*/
export const patternToMidi = (
  bank: Bank,
  patternIndex = bank.current,
  loops = 1
) => {
  const pattern = bank.patterns[patternIndex]!
  const stepTicks = TICKS_PER_BEAT / STEPS_PER_BEAT
  const swingTicks = ((bank.swing / 100) * 2 - 1) * stepTicks
  const notes: MidiNote[] = []
  const stepTick = (index: number) =>
    index * stepTicks + (index % 2 === 1 ? swingTicks : 0)
  for (const [index, hits] of exportedHits(
    bank,
    patternIndex,
    loops
  ).entries()) {
    const tick = stepTick(index)
    const span = stepTick(index + 1) - tick
    for (const hit of hits) {
      const offsets = ratchetOffsets(hit)
      for (const offset of offsets) {
        notes.push({
          tick: Math.round(tick + offset * span),
          note: PADS[hit.track]!.midi,
          velocity: MIDI_VELOCITY[hit.level],
          duration: Math.max(1, Math.round(stepTicks / offsets.length / 2)),
        })
      }
    }
  }

  return encodeMidi([{ channel: DRUM_CHANNEL, notes }], {
    tempo: bank.tempo,
    ticksPerBeat: TICKS_PER_BEAT,
    name: `tDrums pattern ${patternIndex + 1}`,
    end: pattern.length * loops * stepTicks,
  })
}

export type ExportFormat = 'wav' | 'mid'

/**
The format a file name asks for, or undefined when tDrums can't write it.
Only .wav and .mid are written; anything else would get WAV data under the
wrong name.
*/
export const exportFormat = (file: string): ExportFormat | undefined => {
  const extension = file.toLowerCase().split('.').at(-1)
  if (!file.includes('.')) {
    return undefined
  }

  return extension === 'wav' || extension === 'mid' ? extension : undefined
}

/**
The first of `base`, `base-2`, `base-3`, ... for which none of
`base.<extension>` exists yet, so two exports never write over each other.
*/
export const freeExportBase = (
  base: string,
  extensions: readonly string[],
  exists: (file: string) => boolean
): string => {
  const free = (candidate: string) =>
    extensions.every((extension) => !exists(`${candidate}.${extension}`))
  if (free(base)) {
    return base
  }

  let count = 2
  while (!free(`${base}-${count}`)) {
    count++
  }

  return `${base}-${count}`
}
