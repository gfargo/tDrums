import { copyTitle } from '@gfargo/tsoundkit/copies'
import { drumPadColors } from '@gfargo/tsoundkit/drums'
import { appScreen, type MidiShow } from '@gfargo/tsoundkit/midi-input'
import { trackForNote } from './drums/midi.js'
import { PADS } from './drums/pads.js'
import type { MachineState } from './machine/state.js'

/**
The controller's pads, in a color for each kind of drum they play.
*/
const PAD_COLORS = drumPadColors((note) => {
  const track = trackForNote(note)
  return track === undefined ? undefined : PADS[track]
})

/**
What a controller with a screen and lights shows of the machine.
*/
export const controllerShow = (
  state: Pick<
    MachineState,
    'playing' | 'recording' | 'countingIn' | 'muted' | 'kitName'
  > & { readonly bank: Pick<MachineState['bank'], 'current'> }
): MidiShow => ({
  screen: appScreen(`${copyTitle('tDrums')} pat ${state.bank.current + 1}`, {
    recording: state.playing && state.recording,
    countingIn: state.countingIn !== undefined,
    playing: state.playing,
    muted: state.muted,
    idle: state.kitName,
  }),
  picked: state.kitName,
  pads: PAD_COLORS,
})
