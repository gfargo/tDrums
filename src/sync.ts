import {
  barSeconds,
  nextBarAt,
  type SyncChange,
  type SyncGrid,
} from '@gfargo/tsoundkit/sync'

/**
The name the other apps see.
*/
export const SYNC_APP = 'tdrums'

/**
The part of tSoundKit's sync link that tDrums uses (`--sync`), so tests can
pass a fake. Times are seconds on the link's clock, which is the clock the
audio output runs on, started at a different moment.
*/
export type BeatLink = {
  readonly grid: SyncGrid
  readonly role: 'leader' | 'follower'
  /**
  Every app linked, this one included. The leader comes first.
  */
  readonly apps: readonly string[]
  readonly now: number
  setTempo(tempo: number): void
  onChange(listener: (change: SyncChange) => void): () => void
  close(): void
}

/**
What the link is doing, in a few words for the screen.
*/
export const syncStatus = (link: BeatLink): string => {
  if (link.role === 'follower') {
    return `Sync: following ${link.apps[0] ?? 'another app'}`
  }

  return link.apps.length > 1
    ? `Sync: leading (${link.apps.join(', ')})`
    : 'Sync: leading, no other apps yet'
}

/**
When playback that starts with `leadIn` seconds of count-in should start, so
the bar after the count-in lands on the grid's next bar, with at least
`ready` seconds to get going. Times are on the grid's clock.
*/
export const syncedStart = (
  grid: SyncGrid,
  now: number,
  leadIn: number,
  ready: number
): number => nextBarAt(grid, now, ready + leadIn) - leadIn

/**
Where a bar planned for `time` should start: on the grid's nearest bar
line, or on its nearest beat when the grid's bars are another length than
`beatsPerBar`. Times are on the grid's clock.
*/
export const alignBar = (
  grid: SyncGrid,
  time: number,
  beatsPerBar: number
): number => {
  const spacing =
    grid.beatsPerBar === beatsPerBar ? barSeconds(grid) : 60 / grid.tempo
  return grid.anchor + Math.round((time - grid.anchor) / spacing) * spacing
}
