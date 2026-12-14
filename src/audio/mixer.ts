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

  /**
  `masterGain` leaves a busy pattern on the louder kits a little headroom,
  so the limiter after the mixer only catches the biggest hits instead of
  holding the whole groove down.
  */
  constructor(
    readonly sampleRate: number,
    private readonly maxVoices = 64,
    private readonly masterGain = 0.7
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

    // Too many sounds at once: fade out the oldest. Voices only leave the
    // list when they're rendered, so those over by `start` don't count.
    let sounding = 0
    let oldest: Voice | undefined
    for (const voice of this.voices) {
      if (this.endOf(voice) <= start) {
        continue
      }

      sounding++
      if (!oldest && voice.stopAt === undefined) {
        oldest = voice
      }
    }

    if (oldest && sounding > this.maxVoices) {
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

  /**
  Drop every sound that hasn't started yet. Sounds already playing ring on.
  */
  cancelScheduled(): void {
    this.voices = this.voices.filter((voice) => voice.start < this.frame)
  }

  stopAll(): void {
    for (const voice of this.voices) {
      if (voice.stopAt === undefined || voice.stopAt > this.frame) {
        voice.stopAt = this.frame
      }
    }
  }

  /**
  Mix the next `frames` frames into interleaved stereo, at the master gain
  and with no limiting: whatever plays or saves the mix limits it.
  */
  render(frames: number): Float32Array {
    const output = new Float32Array(frames * CHANNELS)
    const from = this.frame
    const to = from + frames

    for (const voice of this.voices) {
      const end = Math.min(to, this.endOf(voice))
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

    this.voices = this.voices.filter((voice) => this.endOf(voice) > to)

    for (const [index, value] of output.entries()) {
      output[index] = value * this.masterGain
    }

    this.frame = to
    return output
  }

  /**
  The frame after a voice's last, fade and all.
  */
  private endOf(voice: Voice): number {
    return Math.min(
      voice.start + voice.sound.length,
      voice.stopAt === undefined ? Infinity : voice.stopAt + this.fadeFrames
    )
  }
}
