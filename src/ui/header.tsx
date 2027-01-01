import React from 'react'
import { copyTitle } from '@gfargo/tsoundkit/copies'
import type { HubState } from '@gfargo/tsoundkit/fx-link'
import {
  fitHeader,
  fxPart,
  headerParts as keepParts,
  playPart,
  recordParts,
  showWait,
  soundPart,
  tempoPart,
  unlessDefault,
  type SoundState,
  type WaitingPart,
} from '@gfargo/tsoundkit/header'
import { HeaderLine } from '@gfargo/tsoundkit/ink'
import { midiPart } from '@gfargo/tsoundkit/midi-input'
import type { MachineState } from '../machine.js'
import { ink } from './theme.js'

/**
One part of the header, as tSoundKit draws it (higher `drop` goes first;
parts with none, and problems, always stay), and for the playing part, the
wait for the other apps' next bar.
*/
export type HeaderPart = WaitingPart

export type HeaderOptions = {
  /**
  How sound comes out: only a problem with it shows.
  */
  readonly sound: SoundState
  /**
  What tFx says about tDrums's strip while it's linked.
  */
  readonly fx?: HubState
  /**
  The MIDI devices that play the pads, by name.
  */
  readonly midi?: readonly string[]
  /**
  The last save of the patterns failed, and none has worked since.
  */
  readonly notSaved?: boolean
}

/**
The header's parts, in order, for this state: the app, whether it plays,
the tempo and recording always; then only what is unusual: song mode, the
click, note repeat, a swing other than 50%, then the kit, the MIDI
device and the link to tFx, which go first, and any problem (no sound, the
patterns not saved), which never goes (DECISION 3).
*/
export const headerParts = (
  state: MachineState,
  { sound, fx, midi = [], notSaved = false }: HeaderOptions
): HeaderPart[] => {
  const { bank } = state
  return keepParts([
    { text: copyTitle('tDrums'), bold: true, color: ink('redBright') },
    playPart({ playing: state.playing, wait: state.barWait }),
    tempoPart(bank.tempo),
    // REC: dim while armed, red with the take's bar while recording, and
    // the beats left while counting in.
    ...recordParts({
      armed: state.recording,
      countingIn: state.countingIn,
      rolling: state.playing,
      bar: state.takeBar,
    }),
    state.muted && { text: 'muted', bold: true, color: ink('yellow') },
    state.songMode && { text: 'song', bold: true, color: ink('cyan'), drop: 1 },
    state.metronome && { text: 'click', color: ink('yellow'), drop: 3 },
    state.noteRepeat && { text: 'repeat', color: ink('magenta'), drop: 4 },
    unlessDefault(bank.swing, 50, { text: `swing ${bank.swing}%`, drop: 2 }),
    { text: `kit ${state.kitName}`, drop: 5 },
    midiPart(midi, { playing: state.playingOn }),
    fxPart(fx),
    notSaved && { text: 'not saved', short: 'unsaved', problem: true },
    soundPart(sound),
  ])
}

/**
The parts that fit in `width` columns, as tSoundKit's `fitHeader` leaves
them: whole, the ones that go first left out, problems kept. Exported for
tests.
*/
export const fitParts = (
  parts: readonly HeaderPart[],
  width: number
): HeaderPart[] => fitHeader(parts, width)

/**
While play waits for the other apps' next bar, the playing part says so,
in tSoundKit's words, in the room it had and any left at the end of the
line. Exported for tests.
*/
export { showWait } from '@gfargo/tsoundkit/header'

export type HeaderProps = HeaderOptions & {
  readonly state: MachineState
  readonly width: number
}

/**
The line at the top: as many of the header's parts as fit, each whole.
*/
export default function Header({ state, width, ...options }: HeaderProps) {
  const parts = showWait(headerParts(state, options), width)
  return <HeaderLine parts={parts} width={width} />
}
