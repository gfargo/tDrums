import { decodeMidi } from '@gfargo/tsoundkit/midi'

/**
A decoded file in the shape the export tests check: tSoundKit's `decodeMidi`,
with every note in one list and each chunk's end tick.
*/
export type ReadNote = {
  tick: number
  channel: number
  note: number
  velocity: number
  duration: number
}

export const readMidi = (bytes: Uint8Array) => {
  const midi = decodeMidi(bytes)
  const notes: ReadNote[] = midi.tracks
    .flatMap((track) =>
      track.notes.map((note) => ({ ...note, channel: track.channel }))
    )
    .toSorted((a, b) => a.tick - b.tick)
  return {
    ...midi,
    tracks: midi.chunks.length,
    ends: midi.chunks.map((chunk) => chunk.end),
    notes,
  }
}
