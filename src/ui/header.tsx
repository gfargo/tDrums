import React from 'react'
import type { HubState } from '@gfargo/tsoundkit/fx-link'
import {
  fitHeader,
  fxPart,
  headerParts as keepParts,
  headerWidth,
  soundPart,
  unlessDefault,
  type HeaderPart as SharedHeaderPart,
  type SoundState,
} from '@gfargo/tsoundkit/header'
import { HeaderLine } from '@gfargo/tsoundkit/ink'
import { barWait, type BarWait } from '@gfargo/tsoundkit/sync'
import type { MachineState } from '../machine.js'
import { ink } from './theme.js'

/**
One part of the header, as tSoundKit draws it (higher `drop` goes first;
parts with none, and problems, always stay), and for the playing part, the
wait for the other apps' next bar.
*/
export type HeaderPart = SharedHeaderPart & {
  /**
  While play waits for the other apps' next bar: the part says so instead,
  counting down the beats.
  */
  readonly wait?: BarWait
}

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
  The last save of the patterns failed, and none has worked since.
  */
  readonly notSaved?: boolean
}

/**
The header's parts, in order, for this state: the app, whether it plays,
the tempo and recording always; then only what is unusual: song mode, the
click, note repeat, a swing other than 50%, then the kit, the link to tFx,
which goes first, and any problem (no sound, the patterns not saved), which
never goes (DECISION 3).
*/
export const headerParts = (
  state: MachineState,
  { sound, fx, notSaved = false }: HeaderOptions
): HeaderPart[] => {
  const { bank } = state
  return keepParts([
    { text: 'tDrums', bold: true, color: ink('redBright') },
    state.playing
      ? {
          text: '▶ playing',
          short: '▶',
          bold: true,
          color: ink('green'),
          wait: state.barWait,
        }
      : { text: '■ stopped', short: '■' },
    { text: `${bank.tempo} BPM`, strong: String(bank.tempo) },
    ...recordParts(state),
    state.songMode && { text: 'song', bold: true, color: ink('cyan'), drop: 1 },
    state.metronome && { text: 'click', color: ink('yellow'), drop: 3 },
    state.noteRepeat && { text: 'repeat', color: ink('magenta'), drop: 4 },
    unlessDefault(bank.swing, 50, { text: `swing ${bank.swing}%`, drop: 2 }),
    { text: `kit ${state.kitName}`, drop: 5 },
    fxPart(fx),
    notSaved && { text: 'not saved', short: 'unsaved', problem: true },
    soundPart(sound),
  ])
}

/**
REC: dim while armed, red with the take's bar while recording, and the
beats left while counting in.
*/
const recordParts = (state: MachineState): HeaderPart[] => {
  if (!state.recording) {
    return []
  }

  if (state.countingIn !== undefined) {
    return [
      { text: '● REC', dim: true },
      {
        text: `count-in ${state.countingIn}`,
        bold: true,
        color: ink('yellow'),
      },
    ]
  }

  if (!state.playing) {
    return [{ text: '● REC', dim: true }]
  }

  return [
    {
      text: `● REC${state.takeBar === undefined ? '' : ` bar ${state.takeBar}`}`,
      bold: true,
      color: ink('red'),
    },
  ]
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
While play waits for the other apps' next bar, the playing part says so in
yellow, in tSoundKit's words: "starts on the next bar, in 3 beats" down to
"in 3", the longest that fits in the room the part had and any left at the
end of the line, so the other parts stay put. Exported for tests.
*/
export const showWait = (
  parts: readonly HeaderPart[],
  width: number
): HeaderPart[] => {
  const spare = Math.max(0, width - headerWidth(parts))
  return parts.map((part) => {
    if (part.wait === undefined) {
      return part
    }

    const text = barWait({ ...part.wait, room: [...part.text].length + spare })
    return text === undefined ? part : { text, color: ink('yellow') }
  })
}

export type HeaderProps = HeaderOptions & {
  readonly state: MachineState
  readonly width: number
}

/**
The line at the top: as many of the header's parts as fit, each whole.
*/
export default function Header({ state, width, ...options }: HeaderProps) {
  const parts = showWait(fitParts(headerParts(state, options), width), width)
  return <HeaderLine parts={parts} width={width} />
}
