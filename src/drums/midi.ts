import type { Level } from '../sequencer/pattern.js'
import { PADS, type PadId } from './pads.js'

/**
How hard a hit at each level is as MIDI, in exports and from MIDI pads.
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
The lowest and highest MIDI notes that play a pad.
*/
export const LOWEST_PAD_NOTE = Math.min(...trackByNote.keys())
export const HIGHEST_PAD_NOTE = Math.max(...trackByNote.keys())

/**
The track a MIDI note plays, or undefined for one no pad stands in for.
*/
export const trackForNote = (note: number): number | undefined =>
  trackByNote.get(note)

/**
The level of a MIDI hit, 1 to 127: the one whose exported velocity is
nearest, so an exported pattern played back in gives the levels it had.
Ghost up to 68, normal up to 108, an accent above.
*/
export const levelForVelocity = (velocity: number): Exclude<Level, 0> => {
  if (velocity <= (MIDI_VELOCITY[1] + MIDI_VELOCITY[2]) / 2) {
    return 1
  }

  return velocity <= (MIDI_VELOCITY[2] + MIDI_VELOCITY[3]) / 2 ? 2 : 3
}
