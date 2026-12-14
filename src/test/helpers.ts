import type { Sink, Timers } from '@gfargo/tsoundkit/stream'
import type { AudioOutput } from '../audio/output.js'
import type { PlayOptions } from '../audio/mixer.js'

type Pending = {
  at: number
  callback: () => void
  every: number | undefined
}

/**
A clock and timers that only move when a test says so.
*/
export class FakeTime {
  time = 0
  private readonly pending = new Map<number, Pending>()
  private nextId = 1

  readonly clock = () => this.time

  readonly timers: Timers = {
    set: (callback, ms) => this.add(callback, ms, undefined),
    clear: (handle) => {
      this.pending.delete(handle as number)
    },
    repeat: (callback, ms) => this.add(callback, ms, ms),
    clearRepeat: (handle) => {
      this.pending.delete(handle as number)
    },
  }

  /**
  Move time forward by `seconds`, running timers as they come due.
  */
  advance(seconds: number): void {
    const end = this.time + seconds
    for (;;) {
      let next: [number, Pending] | undefined
      for (const entry of this.pending) {
        if (entry[1].at <= end && (!next || entry[1].at < next[1].at)) {
          next = entry
        }
      }

      if (!next) {
        break
      }

      const [id, timer] = next
      this.time = timer.at
      if (timer.every === undefined) {
        this.pending.delete(id)
      } else {
        timer.at += Math.max(timer.every, 1) / 1000
      }

      timer.callback()
    }

    this.time = end
  }

  /**
  Jump `seconds` ahead with no timer running in between, as when the
  process is suspended: every timer comes due that much later.
  */
  stall(seconds: number): void {
    this.time += seconds
    for (const timer of this.pending.values()) {
      timer.at += seconds
    }
  }

  get count(): number {
    return this.pending.size
  }

  private add(callback: () => void, ms: number, every: number | undefined) {
    const id = this.nextId++
    this.pending.set(id, {
      at: this.time + Math.max(ms, 0) / 1000,
      callback,
      every,
    })
    return id
  }
}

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

/**
A player that takes everything it's sent, and keeps it.
*/
export const fakeSink = () => {
  const chunks: Uint8Array[] = []
  const ends = { closed: false, finished: false }
  const sink: Sink = {
    write(chunk) {
      chunks.push(chunk)
      return true
    },
    onDrain() {
      // Never full.
    },
    close() {
      ends.closed = true
    },
    finish() {
      ends.finished = true
    },
  }
  return {
    sink,
    chunks,
    ends,
    frames: () => chunks.reduce((sum, chunk) => sum + chunk.length, 0) / 4,
  }
}

/**
The samples a fake player was sent, channels interleaved.
*/
export const pcmOf = (chunks: Uint8Array[]): number[] =>
  chunks.flatMap((chunk) => {
    const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength)
    return Array.from(
      { length: chunk.length / 2 },
      (_, index) => view.getInt16(index * 2, true) / 32_768
    )
  })
