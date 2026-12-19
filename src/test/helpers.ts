import type { AudioOutput } from '../audio/output.js'
import type { PlayOptions } from '../audio/mixer.js'

export type PlayedHit = { id: string; time: number; options: PlayOptions }

/**
An output that remembers what it was asked to play.
*/
export class RecordingOutput implements AudioOutput {
  readonly kind = 'silent'
  readonly name = 'test'
  readonly sounds = new Map<string, Float32Array>()
  readonly played: PlayedHit[] = []
  readonly choked: Array<{ group: string; time: number }> = []
  stopped = 0

  readonly mixDelay: number

  /**
  Nothing is mixed ahead, so a scheduled sound is heard `latency` after its
  time, as one asked for now is.
  */
  constructor(
    private readonly clock: () => number,
    readonly latency = 0,
    options: { mixDelay?: number } = {}
  ) {
    this.mixDelay = options.mixDelay ?? 0
  }

  get heardDelay(): number {
    return this.latency
  }

  now(): number {
    return this.clock()
  }

  heardAt(time: number): number {
    return Math.max(time, this.clock()) + this.latency
  }

  load(id: string, sound: Float32Array): void {
    this.sounds.set(id, sound)
  }

  play(id: string, time: number, options: PlayOptions = {}): void {
    this.played.push({ id, time, options })
  }

  choke(group: string, time: number): void {
    this.choked.push({ group, time })
  }

  /**
  Forgets the hits asked for after now, as a real output drops them.
  */
  cancelScheduled(): void {
    const now = this.clock()
    const kept = this.played.filter((hit) => hit.time <= now)
    this.played.splice(0, this.played.length, ...kept)
  }

  stopAll(): void {
    this.stopped++
  }

  close(): void {
    // Nothing to close.
  }

  ids(filter?: (hit: PlayedHit) => boolean): string[] {
    return this.played
      .filter((hit) => filter?.(hit) ?? true)
      .map((hit) => hit.id)
  }
}
