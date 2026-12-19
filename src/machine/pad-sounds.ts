import { PADS, type PadId } from '../drums/pads.js'
import {
  loadPadSample,
  sampleProblemText,
  type PadSampleProblem,
} from '../drums/pad-samples.js'
import { shapeSound, TunedSounds, type SoundSet } from '../drums/sounds.js'
import type { MachineCore } from './state.js'

export type PadSoundsHost = MachineCore & {
  readonly isDisposed: () => boolean
}

/**
What each pad plays: the kit's sound or the pad's own sample, tuned and
shaped by the pad's settings, loaded into the output.
*/
export class PadSounds {
  // Each pad's own sample, while the bank asks for it.
  private readonly padSamples = new Map<
    PadId,
    { file: string; sound: Float32Array }
  >()

  private readonly problems = new Map<PadId, PadSampleProblem>()
  private readonly tuningTimers = new Set<unknown>()

  /**
  The pads' tuned sounds made so far.
  */
  readonly tuned = new TunedSounds()

  constructor(
    private readonly host: PadSoundsHost,
    private sounds: SoundSet
  ) {}

  /**
  What each pad plays now: the kit's sounds, with each pad's own sample in
  place of its sound.
  */
  get soundSet(): SoundSet {
    if (this.padSamples.size === 0) {
      return this.sounds
    }

    const sounds = { ...this.sounds.sounds }
    for (const [id, { sound }] of this.padSamples) {
      sounds[id] = sound
    }

    return { name: this.sounds.name, sounds }
  }

  /**
  Which pads' own samples couldn't be loaded, or undefined when all could.
  */
  get problemText(): string | undefined {
    return this.problems.size > 0
      ? sampleProblemText(this.problems.values())
      : undefined
  }

  /**
  Play another kit's sounds.
  */
  use(set: SoundSet): void {
    this.sounds = set
    this.loadAll()
  }

  loadAll(): void {
    for (const track of PADS.keys()) {
      this.load(track)
    }
  }

  load(track: number, reload = false): void {
    const { output, timers } = this.host
    const pad = PADS[track]!
    this.syncSample(pad.id, reload)
    const sound = this.soundFor(pad.id)
    const settings = this.host.getState().bank.pads[pad.id]
    if (this.tuned.ready(sound, settings.tune)) {
      output.load(pad.id, shapeSound(sound, settings, this.tuned))
      return
    }

    // A long sound is tuned bit by bit, so the player never runs dry. The pad
    // keeps its last sound until then.
    this.tuned.make(
      sound,
      settings.tune,
      (step) => {
        const handle = timers.set(() => {
          this.tuningTimers.delete(handle)
          step()
        }, 0)
        this.tuningTimers.add(handle)
      },
      () => {
        const now = this.host.getState().bank.pads[pad.id]
        if (
          !this.host.isDisposed() &&
          this.soundFor(pad.id) === sound &&
          now.tune === settings.tune
        ) {
          output.load(pad.id, shapeSound(sound, now, this.tuned))
        }
      }
    )
  }

  dispose(): void {
    for (const handle of this.tuningTimers) {
      this.host.timers.clear(handle)
    }

    this.tuningTimers.clear()
  }

  private soundFor(id: PadId): Float32Array {
    return this.padSamples.get(id)?.sound ?? this.sounds.sounds[id]
  }

  /**
  Load or drop a pad's own sample to match the bank. A file that can't be
  loaded leaves the kit's sound on the pad, and the pad is marked missing.
  With `reload`, a file the pad already has is read again if it changed.
  */
  private syncSample(id: PadId, reload = false): void {
    const state = this.host.getState()
    const file = state.bank.pads[id].sample
    const loaded = this.padSamples.get(id)
    let problem: PadSampleProblem | undefined
    if (file === undefined) {
      this.padSamples.delete(id)
    } else if (reload || loaded?.file !== file) {
      try {
        this.padSamples.set(id, { file, sound: loadPadSample(file) })
      } catch (error) {
        this.padSamples.delete(id)
        problem = { pad: id, file, reason: (error as Error).message }
      }
    }

    if (problem) {
      this.problems.set(id, problem)
    } else {
      this.problems.delete(id)
    }

    const missing = state.missingSamples.has(id)
    if (missing === (problem !== undefined)) {
      return
    }

    const missingSamples = new Set(state.missingSamples)
    if (problem) {
      missingSamples.add(id)
    } else {
      missingSamples.delete(id)
    }

    this.host.set({ missingSamples })
  }
}
