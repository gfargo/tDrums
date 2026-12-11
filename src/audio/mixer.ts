/**
A small software mixer: sounds are scheduled at exact frames and mixed into
interleaved stereo. It knows nothing about drums, so the same mixer can play
a bass line, chords or a lead.
*/

export type PlayOptions = {
  /**
  Linear gain, 1 = full level.
  */
  gain?: number
  /**
  -1 = hard left, 0 = centre, 1 = hard right.
  */
  pan?: number
  /**
  Starting a sound cuts off every other sound in the same group, like an
  open hi-hat closed by the pedal.
  */
  chokeGroup?: string
}

type Voice = {
  sound: Float32Array
  start: number
  left: number
  right: number
  group: string | undefined
  /**
  Frame at which the voice starts fading out, if it was cut off.
  */
  stopAt: number | undefined
}

export const CHANNELS = 2

export class Mixer {
  /**
  The next frame `render` will produce.
  */
  frame = 0
  private voices: Voice[] = []
  private readonly fadeFrames: number

  constructor(
    readonly sampleRate: number,
    private readonly maxVoices = 64,
    private readonly masterGain = 0.9
  ) {
    // A few milliseconds of fade avoids a click when a sound is cut off.
    this.fadeFrames = Math.max(1, Math.round(sampleRate * 0.004))
  }

  get activeVoices(): number {
    return this.voices.length
  }

  /**
  Play `sound` (mono, at the mixer's sample rate) starting at `atFrame`.
  Frames already rendered are in the past, so a late sound starts at once.
  */
  play(sound: Float32Array, atFrame: number, options: PlayOptions = {}): void {
    if (sound.length === 0) {
      return
    }

    const start = Math.max(this.frame, Math.round(atFrame))
    const { gain = 1, pan = 0, chokeGroup } = options
    if (chokeGroup !== undefined) {
      this.choke(chokeGroup, start)
    }

    // Constant-power pan.
    const angle = ((Math.max(-1, Math.min(1, pan)) + 1) * Math.PI) / 4
    this.voices.push({
      sound,
      start,
      left: Math.cos(angle) * gain,
      right: Math.sin(angle) * gain,
      group: chokeGroup,
      stopAt: undefined,
    })

    if (this.voices.length <= this.maxVoices) {
      return
    }

    // Too many sounds at once: fade out the oldest.
    const oldest = this.voices.find((voice) => voice.stopAt === undefined)
    if (oldest) {
      oldest.stopAt = start
    }
  }

  /**
  Fade out every sound in `group` that started before `atFrame`.
  */
  choke(group: string, atFrame: number): void {
    const at = Math.max(this.frame, Math.round(atFrame))
    for (const voice of this.voices) {
      if (
        voice.group === group &&
        voice.start < at &&
        (voice.stopAt === undefined || voice.stopAt > at)
      ) {
        voice.stopAt = at
      }
    }
  }

  stopAll(): void {
    for (const voice of this.voices) {
      if (voice.stopAt === undefined || voice.stopAt > this.frame) {
        voice.stopAt = this.frame
      }
    }
  }

  /**
  Mix the next `frames` frames into interleaved stereo.
  */
  render(frames: number): Float32Array {
    const output = new Float32Array(frames * CHANNELS)
    const from = this.frame
    const to = from + frames

    for (const voice of this.voices) {
      const end = Math.min(
        to,
        voice.start + voice.sound.length,
        voice.stopAt === undefined ? Infinity : voice.stopAt + this.fadeFrames
      )
      for (let frame = Math.max(from, voice.start); frame < end; frame++) {
        let value = voice.sound[frame - voice.start]!
        if (voice.stopAt !== undefined && frame >= voice.stopAt) {
          value *= 1 - (frame - voice.stopAt) / this.fadeFrames
        }

        const index = (frame - from) * CHANNELS
        output[index]! += value * voice.left
        output[index + 1]! += value * voice.right
      }
    }

    this.voices = this.voices.filter(
      (voice) =>
        voice.start + voice.sound.length > to &&
        (voice.stopAt === undefined || voice.stopAt + this.fadeFrames > to)
    )

    for (const [index, value] of output.entries()) {
      output[index] = softClip(value * this.masterGain)
    }

    this.frame = to
    return output
  }
}

const KNEE = 0.7

/**
Leaves quiet audio alone and rounds off peaks instead of clipping them hard.
*/
export const softClip = (value: number): number => {
  const magnitude = Math.abs(value)
  if (magnitude <= KNEE) {
    return value
  }

  const over = (magnitude - KNEE) / (1 - KNEE)
  return Math.sign(value) * (KNEE + (1 - KNEE) * Math.tanh(over))
}
