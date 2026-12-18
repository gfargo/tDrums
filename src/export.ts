import { Limiter } from '@gfargo/tsoundkit/dsp'
import {
  DEFAULT_TICKS_PER_BEAT as TICKS_PER_BEAT,
  DRUM_CHANNEL,
  encodeMidi,
  type MidiNote,
} from '@gfargo/tsoundkit/midi'
import { shortPath } from '@gfargo/tsoundkit/text'
import { encodeWav, Pcm16Encoder } from '@gfargo/tsoundkit/wav'
import type { Bank } from './bank.js'
import { CHANNELS, Mixer } from './audio/mixer.js'
import { PADS } from './drums/pads.js'
import { shapeSound, type SoundSet, type TunedSounds } from './drums/sounds.js'
import { hitsAt, ratchetOffsets, seededRandom, type Hit } from './hits.js'
import { isEmpty, STEPS_PER_BEAT, type Level } from './sequencer/pattern.js'
import { Transport } from './sequencer/transport.js'
import { SYNTH_RATE } from './drums/synth.js'

const MIDI_VELOCITY: Record<Level, number> = { 0: 0, 1: 45, 2: 92, 3: 124 }

/**
Pattern slots to export one after another: one pattern `loops` times, or
the song `loops` times through.
*/
export type Chain = readonly number[]

/**
One pattern, `loops` times.
*/
export const repeatPattern = (patternIndex: number, loops = 1): Chain =>
  Array.from({ length: loops }, () => patternIndex)

/**
The song, `loops` times through.
*/
export const songChain = (bank: Bank, loops = 1): Chain =>
  Array.from({ length: loops }, () => bank.song).flat()

/**
What the export key says it saved, to fit a window `columns` wide: the
folder kept, the home folder as ~, and the middle of a long path cut, so
the end of the message isn't where the folder goes missing.
*/
export const savedText = (wav: string, columns = 80, home?: string): string => {
  // The padding, then "Saved " and " and .mid".
  const room = Math.max(20, columns - 2 - 15)
  return `Saved ${shortPath(wav, room, home === undefined ? {} : { home })} and .mid`
}

/**
Why a chain can't be exported because it would be silence: every pattern
in it is empty. Undefined when something plays.
*/
export const emptyChainProblem = (
  bank: Bank,
  chain: Chain
): string | undefined => {
  if (chain.some((slot) => !isEmpty(bank.patterns[slot]!))) {
    return undefined
  }

  const slots = [...new Set(chain)]
  return slots.length === 1
    ? `Pattern ${slots[0]! + 1} is empty: there's nothing to export`
    : "The song's patterns are all empty: there's nothing to export"
}

/**
How many steps a chain of patterns lasts.
*/
const chainSteps = (bank: Bank, chain: Chain): number =>
  chain.reduce((sum, slot) => sum + bank.patterns[slot]!.length, 0)

/**
Which step of its pattern each step of a chain is. Swing goes by these, as
playback's does, so each pattern starts on the beat.
*/
const chainStepNumbers = (bank: Bank, chain: Chain): number[] =>
  chain.flatMap((slot) =>
    Array.from({ length: bank.patterns[slot]!.length }, (_, step) => step)
  )

/**
Which hits an export of a chain plays on each step. Steps with a chance
under 100 % are decided by a seeded random stream, so the same chain always
exports the same hits, and the WAV and MIDI files of one export agree.
*/
export const chainHits = (bank: Bank, chain: Chain, seed = 1): Hit[][] => {
  const random = seededRandom(seed)
  return chain.flatMap((slot) =>
    Array.from({ length: bank.patterns[slot]!.length }, (_, step) =>
      hitsAt(bank, slot, step, random)
    )
  )
}

/**
Which hits an export of one pattern plays on each step, `loops` times
through.
*/
export const exportedHits = (
  bank: Bank,
  patternIndex = bank.current,
  loops = 1,
  seed = 1
): Hit[][] => chainHits(bank, repeatPattern(patternIndex, loops), seed)

/**
Render a pattern to stereo audio, `loops` times through, plus the tail of
the last hits.
*/
export const renderPattern = (
  bank: Bank,
  sounds: SoundSet,
  patternIndex = bank.current,
  loops = 1
): Float32Array => renderChain(bank, sounds, repeatPattern(patternIndex, loops))

/**
The most times `--loops` can play a pattern or the song.
*/
export const MAX_LOOPS = 256

/**
The longest WAV export, in seconds. The whole file is held in memory while
it's written, so a longer one could use more than a computer has.
*/
export const MAX_WAV_SECONDS = 20 * 60

/**
How long a chain of patterns plays, in seconds, without the tail of its
last hits.
*/
export const chainSeconds = (bank: Bank, chain: Chain): number =>
  (chainSteps(bank, chain) * 60) / bank.tempo / STEPS_PER_BEAT

/**
Why a chain is too long to write as a WAV file, or undefined.
*/
export const wavLengthProblem = (
  bank: Bank,
  chain: Chain
): string | undefined => {
  const seconds = chainSeconds(bank, chain)
  if (seconds <= MAX_WAV_SECONDS) {
    return undefined
  }

  const minutes = Math.ceil(seconds / 60)
  return `Too long for a WAV file: ${minutes} minutes, and the most is ${MAX_WAV_SECONDS / 60}`
}

/**
Frames of audio rendered between pauses: a second's worth, so the app can
draw and keep playing while it exports.
*/
const SLICE_FRAMES = SYNTH_RATE

/**
Frames mixed at a time within a slice. The mixer only hears of hits a block
ahead, as in playback, so a busy second doesn't count against its voice cap
all at once and cut off a crash that's still ringing.
*/
const BLOCK_FRAMES = 512

/**
How to render a chain.
*/
export type RenderOptions = {
  /**
  End exactly on the loop, with the tail of the last hits carried over the
  start.
  */
  loopReady?: boolean
  /**
  Tuned sounds already made, such as the app's, so the export doesn't
  resample them all again before its first pause.
  */
  tuned?: TunedSounds
}

/**
Render a chain a slice at a time, yielding between slices; returns the
whole of it.
*/
function* renderSlices(
  bank: Bank,
  sounds: SoundSet,
  chain: Chain,
  { loopReady = false, tuned }: RenderOptions = {}
): Generator<void, Float32Array> {
  const mixer = new Mixer(SYNTH_RATE)
  const shaped = PADS.map((pad) =>
    shapeSound(sounds.sounds[pad.id], bank.pads[pad.id], tuned)
  )
  const transport = new Transport({
    clock: () => 0,
    tempo: bank.tempo,
    swing: bank.swing,
    onStep() {
      // Only used for its timing maths.
    },
  })
  const steps = chainSteps(bank, chain)
  const chained = chainHits(bank, chain)
  const stepNumbers = chainStepNumbers(bank, chain)
  // A loop-ready file starts as the chain sounds when it comes round again:
  // its last patterns play first, unheard, so their ringing hits carry over
  // the start, and the file ends exactly where the loop does. A sound longer
  // than the loop rings on from a loop or more back, so the lead goes back
  // as far as the longest sound the chain plays.
  const longest = Math.max(
    0,
    ...new Set(chained.flat().map((hit) => shaped[hit.track]!.length))
  )
  let lead = 0
  if (loopReady) {
    let back = 0
    do {
      lead += bank.patterns[chain.at(-1 - (back++ % chain.length))!]!.length
    } while (lead * transport.stepDuration * SYNTH_RATE < longest)
  }

  // Which step of the chain each step of the lead is.
  const leadSteps = Array.from(
    { length: lead },
    (_, index) => (((index - lead) % steps) + steps) % steps
  )
  const leadHits = leadSteps.map((index) => chained[index]!)
  const numbers = [
    ...leadSteps.map((index) => stepNumbers[index]!),
    ...stepNumbers,
  ]
  const stepTime = (index: number) =>
    index * transport.stepDuration + transport.swingFor(numbers[index] ?? 0)
  const queue: Array<{ start: number; sound: Float32Array; hit: Hit }> = []
  let tail = 0
  for (const [index, hits] of [...leadHits, ...chained].entries()) {
    const time = stepTime(index)
    const span = stepTime(index + 1) - time
    for (const hit of hits) {
      const sound = shaped[hit.track]!
      for (const offset of ratchetOffsets(hit)) {
        const start = (time + offset * span) * SYNTH_RATE
        queue.push({ start, sound, hit })
        tail = Math.max(tail, start + sound.length)
      }
    }
  }

  // A ratchet's later hits can start after the next step's first.
  queue.sort((a, b) => a.start - b.start)
  const skipped = Math.round(lead * transport.stepDuration * SYNTH_RATE)
  const loopEnd =
    Math.round((lead + steps) * transport.stepDuration * SYNTH_RATE) - skipped
  const frames = loopReady
    ? skipped + loopEnd
    : Math.max(loopEnd, Math.ceil(tail))
  // Limit as playback does, and drop the limiter's look-ahead from the start
  // so the first hit is still on frame 0.
  const limiter = new Limiter({ sampleRate: SYNTH_RATE, channels: CHANNELS })
  const { latency } = limiter
  const audio = new Float32Array(frames * CHANNELS)
  let next = 0
  const total = frames + latency
  for (let from = 0; from < total; from += SLICE_FRAMES) {
    const sliceEnd = Math.min(from + SLICE_FRAMES, total)
    for (let block = from; block < sliceEnd; block += BLOCK_FRAMES) {
      const count = Math.min(BLOCK_FRAMES, sliceEnd - block)
      while (next < queue.length && queue[next]!.start < block + count) {
        const { start, sound, hit } = queue[next++]!
        mixer.play(sound, start, {
          gain: hit.gain,
          pan: hit.pan,
          chokeGroup: hit.chokeGroup,
        })
      }

      const mixed = limiter.process(mixer.render(count))
      // The block is the audio from `latency` frames earlier.
      const skip = Math.max(0, latency - block)
      audio.set(
        mixed.subarray(skip * CHANNELS),
        (block + skip - latency) * CHANNELS
      )
    }

    yield
  }

  // A view rather than a copy: a long export would copy for a while.
  return audio.subarray(skipped * CHANNELS)
}

/**
Render a chain a slice at a time, then encode it as a WAV file a slice at a
time, yielding between slices.
*/
function* wavSlices(
  bank: Bank,
  sounds: SoundSet,
  chain: Chain,
  options: RenderOptions = {}
): Generator<void, Uint8Array> {
  const rendering = renderSlices(bank, sounds, chain, options)
  let rendered = rendering.next()
  while (!rendered.done) {
    yield
    rendered = rendering.next()
  }

  const audio = rendered.value
  // An empty file's header, its sizes then set for the audio that follows.
  const header = encodeWav(new Float32Array(0), SYNTH_RATE, CHANNELS)
  const bytes = new Uint8Array(header.length + audio.length * 2)
  bytes.set(header)
  const view = new DataView(bytes.buffer)
  view.setUint32(4, bytes.length - 8, true)
  // The data chunk's size ends the header.
  view.setUint32(header.length - 4, audio.length * 2, true)
  // One encoder carries its dither on from slice to slice, so the file is
  // the same as `encodeWav` makes in one go.
  const encoder = new Pcm16Encoder()
  const samples = SLICE_FRAMES * CHANNELS
  for (let from = 0; from < audio.length; from += samples) {
    yield
    bytes.set(
      encoder.encode(audio.subarray(from, from + samples)),
      header.length + from * 2
    )
  }

  return bytes
}

/**
Run a slice generator to its end at once.
*/
const finish = <T>(slices: Generator<void, T>): T => {
  for (;;) {
    const { done, value } = slices.next()
    if (done) {
      return value
    }
  }
}

/**
Run a slice generator to its end, pausing between slices.
*/
const finishWithPauses = async <T>(
  slices: Generator<void, T>,
  pause: () => Promise<void>
): Promise<T> => {
  for (;;) {
    const { done, value } = slices.next()
    if (done) {
      return value
    }

    // eslint-disable-next-line no-await-in-loop -- one slice at a time
    await pause()
  }
}

/**
Render patterns one after another to stereo audio, as playback chains them,
plus the tail of the last hits; or, `loopReady`, ending exactly on the loop
with that tail carried over the start.
*/
export const renderChain = (
  bank: Bank,
  sounds: SoundSet,
  chain: Chain,
  loopReady = false
): Float32Array => finish(renderSlices(bank, sounds, chain, { loopReady }))

/**
Wait for whatever else is due, such as drawing the screen and playing.
*/
const breathe = async () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve)
  })

/**
`renderChain` a second of audio at a time, letting the app draw and play
in between.
*/
export const renderChainInSlices = async (
  bank: Bank,
  sounds: SoundSet,
  chain: Chain,
  {
    pause = breathe,
    ...options
  }: RenderOptions & { pause?: () => Promise<void> } = {}
): Promise<Float32Array> =>
  finishWithPauses(renderSlices(bank, sounds, chain, options), pause)

export const patternToWav = (
  bank: Bank,
  sounds: SoundSet,
  patternIndex = bank.current,
  loops = 1
) => chainToWav(bank, sounds, repeatPattern(patternIndex, loops))

export const chainToWav = (
  bank: Bank,
  sounds: SoundSet,
  chain: Chain,
  loopReady = false
) => finish(wavSlices(bank, sounds, chain, { loopReady }))

/**
`chainToWav` a second of audio at a time, rendered then encoded, letting the
app draw and play in between.
*/
export const chainToWavInSlices = async (
  bank: Bank,
  sounds: SoundSet,
  chain: Chain,
  {
    pause = breathe,
    ...options
  }: RenderOptions & { pause?: () => Promise<void> } = {}
): Promise<Uint8Array> =>
  finishWithPauses(wavSlices(bank, sounds, chain, options), pause)

/**
The pattern as General MIDI drum notes on channel 10, with swing.
*/
export const patternToMidi = (
  bank: Bank,
  patternIndex = bank.current,
  loops = 1
) =>
  chainToMidi(
    bank,
    repeatPattern(patternIndex, loops),
    `tDrums pattern ${patternIndex + 1}`
  )

/**
Patterns one after another as General MIDI drum notes on channel 10, with
swing.
*/
export const chainToMidi = (bank: Bank, chain: Chain, name = 'tDrums song') => {
  const stepTicks = TICKS_PER_BEAT / STEPS_PER_BEAT
  const swingTicks = ((bank.swing / 100) * 2 - 1) * stepTicks
  const notes: MidiNote[] = []
  const numbers = chainStepNumbers(bank, chain)
  const stepTick = (index: number) =>
    index * stepTicks + ((numbers[index] ?? 0) % 2 === 1 ? swingTicks : 0)
  for (const [index, hits] of chainHits(bank, chain).entries()) {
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
    name,
    end: chainSteps(bank, chain) * stepTicks,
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
