import type { MidiInputEvent } from '@gfargo/tsoundkit/midi-input'
import type { Level } from '../sequencer/pattern.js'
import { PADS, type PadId } from './pads.js'

/**
How hard a hit at each level is in a MIDI export.
*/
export const MIDI_VELOCITY: Record<Level, number> = {
  0: 0,
  1: 45,
  2: 92,
  3: 124,
}

/**
General MIDI's other drums that a pad stands in for, beside the note the pad
exports as (`PADS[n].midi`).
*/
const OTHER_NOTES: Partial<Record<PadId, readonly number[]>> = {
  // Acoustic bass drum.
  kick: [35],
  // Electric snare, which many kits send for the snare's rim.
  snare: [40],
  // Pedal hi-hat: it chokes the open hat, as the foot does.
  closedHat: [44],
  // Low and high floor tom.
  lowTom: [41, 43],
  // Hi-mid tom.
  midTom: [48],
  // Chinese cymbal, splash and crash 2.
  crash: [52, 55, 57],
  // Ride bell and ride 2.
  ride: [53, 59],
}

const trackByNote = new Map<number, number>(
  PADS.flatMap((pad, track) =>
    [pad.midi, ...(OTHER_NOTES[pad.id] ?? [])].map(
      (note) => [note, track] as const
    )
  )
)

/**
The track a MIDI note plays, or undefined for one no pad stands in for.
*/
export const trackForNote = (note: number): number | undefined =>
  trackByNote.get(note)

/**
The hardest a MIDI hit can be and still be a ghost, and still be normal.
They go by how pads are played, not by the velocities exports use: hits at
an ordinary strength on a Launchkey MK3's pads came out at 37 to 64, and
light ones under 30. Pads set to one velocity mostly send 100, which stays
normal.
*/
const HARDEST_GHOST = 30
const HARDEST_NORMAL = 100

/**
The level of a MIDI hit, 1 to 127.
*/
export const levelForVelocity = (velocity: number): Exclude<Level, 0> => {
  if (velocity <= HARDEST_GHOST) {
    return 1
  }

  return velocity <= HARDEST_NORMAL ? 2 : 3
}

/**
The pad a struck MIDI key or pad plays, and at which level, or undefined when
no pad is on its note. A controller's pads and its keys play alike, on any
channel, so a plain keyboard plays the drums too. The one place that decides
what a MIDI hit means here.
*/
export const midiHit = ({
  note,
  velocity,
}: Pick<Extract<MidiInputEvent, { type: 'noteOn' }>, 'note' | 'velocity'>):
  { track: number; level: Level } | undefined => {
  const track = trackForNote(note)
  return track === undefined
    ? undefined
    : { track, level: levelForVelocity(velocity) }
}
