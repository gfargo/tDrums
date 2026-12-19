import { countInLength } from '@gfargo/tsoundkit/click'
import { beatsUntil, syncWords, type BarWait } from '@gfargo/tsoundkit/sync'
import type { Transport } from '../sequencer/transport.js'
import { alignBar, SYNC_APP, syncedStart, type BeatLink } from '../sync.js'
import { BEATS_PER_BAR, type MachineCore } from './state.js'

/**
Seconds to get ready before a synced start, on top of the output latency.
*/
const SYNC_READY = 0.1

export type SyncHost = MachineCore & {
  readonly transport: Transport
}

/**
Keeps the machine on the link's beat (`--sync`): its tempo, where its bars
fall, and the beats a synced start waits.
*/
export class SyncFollower {
  private unlink: (() => void) | undefined
  // Wakes when the beats left before a synced start is heard change.
  private waitTimer: unknown

  constructor(
    private readonly host: SyncHost,
    private readonly link: BeatLink
  ) {}

  /**
  Take the link's tempo now, and follow it from here on.
  */
  start(): void {
    this.followGrid()
    this.unlink = this.link.onChange(() => {
      this.followGrid()
    })
  }

  /**
  When play with `countInBars` of count-in should start, so the pattern's
  first bar (after any count-in) is heard on the other apps' next bar.
  */
  startTime(countInBars: number): number {
    const { output, transport } = this.host
    const leadIn = countInLength(countInBars, transport.tempo, BEATS_PER_BAR)
    return (
      syncedStart(
        this.link.grid,
        this.link.now,
        leadIn,
        SYNC_READY + output.latency
      ) - this.gridShift()
    )
  }

  /**
  The other apps follow, and the link answers with the new grid.
  */
  setTempo(tempo: number): void {
    this.link.setTempo(tempo)
  }

  /**
  Move the next bar onto the grid's bar line, making up for clocks drifting
  apart and for a tempo change part way through a bar.
  */
  alignToGrid(time: number): number {
    const shift = this.gridShift()
    return alignBar(this.link.grid, time + shift, BEATS_PER_BAR) - shift
  }

  /**
  While a synced start waits for the grid's bar with nothing heard yet,
  show how many beats are left, and wake again when that changes. Read
  from the transport each time, as a tempo change can move the start.
  */
  countWait(): void {
    const { timers, transport } = this.host
    timers.clear(this.waitTimer)
    this.waitTimer = undefined
    const first = transport.firstStepTime
    const wait: BarWait | undefined =
      first === undefined
        ? undefined
        : {
            // Grid times are when a sound is heard.
            startsAt: first + this.gridShift(),
            now: this.link.now,
            tempo: this.link.grid.tempo,
          }
    const beats =
      wait === undefined ? 0 : beatsUntil(wait.startsAt, wait.now, wait.tempo)
    const shown = this.host.getState().barWait
    if (wait === undefined || beats === 0) {
      if (shown !== undefined) {
        this.host.set({ barWait: undefined })
      }

      return
    }

    if (
      shown?.tempo !== wait.tempo ||
      Math.abs(shown.startsAt - wait.startsAt) > 0.001 ||
      beatsUntil(shown.startsAt, shown.now, shown.tempo) !== beats
    ) {
      this.host.set({ barWait: wait })
    }

    // The count drops a beat before the start, then each beat after.
    const beat = 60 / wait.tempo
    const untilNext = wait.startsAt - wait.now - (beats - 1) * beat
    this.waitTimer = timers.set(
      () => {
        this.waitTimer = undefined
        this.countWait()
      },
      Math.max(1, untilNext * 1000 + 1)
    )
  }

  /**
  Stop counting down to a synced start.
  */
  stopWaiting(): void {
    this.host.timers.clear(this.waitTimer)
  }

  close(): void {
    this.unlink?.()
    this.link.close()
  }

  /**
  Add to a time a sound is scheduled for to get when it's heard, on the
  link's clock. Worked out each time: the output's clock can be nudged.
  Steps are scheduled ahead, so they don't wait the stream's lead.
  */
  private gridShift(): number {
    return this.link.now - this.host.output.now() + this.host.output.heardDelay
  }

  /**
  Take the link's tempo when another app changed it (without sending it
  back), keep to its beat, and show who's linked.
  */
  private followGrid(): void {
    const { transport } = this.host
    const { tempo } = this.link.grid
    if (Math.abs(tempo - transport.tempo) > 1e-6) {
      transport.tempo = tempo
      const { bank } = this.host.getState()
      this.host.updateBank(
        { ...bank, tempo: Math.round(tempo * 10) / 10 },
        false
      )
    }

    // The beat stays where it was on the grid; steps already handed out
    // went at the old tempo, so the next one moves to meet it.
    transport.realign()
    const sync = syncWords(this.link, { self: SYNC_APP })
    if (sync.join('\n') !== this.host.getState().sync?.join('\n')) {
      this.host.set({ sync })
    }

    // A start still waiting may have moved, and its beats with the tempo.
    if (this.host.getState().barWait !== undefined) {
      this.countWait()
    }
  }
}
