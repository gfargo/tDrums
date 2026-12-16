import React from 'react'
import { Text } from '@gfargo/tsoundkit/ink'
import { barWait, type BarWait } from '@gfargo/tsoundkit/sync'
import type { MachineState } from '../machine.js'
import { ink } from './theme.js'

/**
One part of the header: its text, how it's drawn, and how soon it goes
when the window is too narrow for all of them (higher goes first; parts
with no `drop` always stay).
*/
export type HeaderPart = {
  readonly text: string
  /**
  The start of the text drawn bold, such as the tempo's number.
  */
  readonly strong?: string
  /**
  A shorter text for when even the parts that stay don't fit.
  */
  readonly short?: string
  readonly drop?: number
  readonly bold?: boolean
  readonly dim?: boolean
  readonly color?: string
  /**
  While play waits for the other apps' next bar: the part says so instead,
  counting down the beats.
  */
  readonly wait?: BarWait
}

/**
The space between parts of the header.
*/
const GAP = '  '

/**
The header's parts, in order, for this state: the app, whether it plays,
the tempo and recording always; then what is on (song, click, repeat), the
swing, the kit, the key-release note and the sound player, which go in
about the reverse order when the window is narrow.
*/
export const headerParts = (
  state: MachineState,
  {
    estimated,
    soundText,
  }: { readonly estimated: boolean; readonly soundText: string }
): HeaderPart[] => {
  const { bank } = state
  const parts: Array<HeaderPart | false> = [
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
    bank.swing === 50
      ? { text: 'swing 50%', dim: true, drop: 8 }
      : { text: `swing ${bank.swing}%`, drop: 2 },
    { text: `kit ${state.kitName}`, drop: 5 },
    estimated && { text: 'releases estimated', dim: true, drop: 7 },
    { text: soundText, dim: true, drop: 9 },
  ]
  return parts.filter((part) => part !== false)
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

const lineWidth = (parts: readonly HeaderPart[]) =>
  parts.reduce((total, part) => total + [...part.text].length, 0) +
  GAP.length * Math.max(0, parts.length - 1)

/**
The parts that fit in `width` columns: the ones that go first are left out,
whole, until the rest fit, so nothing is cut off mid-word. If even the
parts that stay don't fit, those with a shorter text use it. Exported for
tests.
*/
export const fitParts = (
  parts: readonly HeaderPart[],
  width: number
): HeaderPart[] => {
  let shown = [...parts]
  while (lineWidth(shown) > width) {
    // The part that goes first, the last one on a tie.
    let worst: HeaderPart | undefined
    for (const part of shown) {
      if (part.drop !== undefined && part.drop >= (worst?.drop ?? 0)) {
        worst = part
      }
    }

    if (worst === undefined) {
      return shown.map((part) =>
        part.short === undefined ? part : { ...part, text: part.short }
      )
    }

    shown = shown.filter((part) => part !== worst)
  }

  return shown
}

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
  const spare = Math.max(0, width - lineWidth(parts))
  return parts.map((part) => {
    if (part.wait === undefined) {
      return part
    }

    const text = barWait({ ...part.wait, room: [...part.text].length + spare })
    return text === undefined ? part : { text, color: ink('yellow') }
  })
}

export type HeaderProps = {
  readonly state: MachineState
  /**
  Key releases are estimated in this terminal.
  */
  readonly estimated: boolean
  readonly soundText: string
  readonly width: number
}

/**
The line at the top: as many of the header's parts as fit, each whole.
*/
export default function Header({
  state,
  estimated,
  soundText,
  width,
}: HeaderProps) {
  const parts = showWait(
    fitParts(headerParts(state, { estimated, soundText }), width),
    width
  )
  return (
    <Text wrap="truncate-end">
      {parts.map((part, index) => {
        const rest =
          part.strong !== undefined && part.text.startsWith(part.strong)
            ? part.text.slice(part.strong.length)
            : undefined
        return (
          <Text key={index}>
            {index > 0 ? GAP : ''}
            {rest === undefined ? (
              <Text bold={part.bold} dimColor={part.dim} color={part.color}>
                {part.text}
              </Text>
            ) : (
              <Text dimColor={part.dim} color={part.color}>
                <Text bold>{part.strong}</Text>
                {rest}
              </Text>
            )}
          </Text>
        )
      })}
    </Text>
  )
}
