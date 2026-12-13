import React from 'react'
import type { KeyMap } from '@gfargo/tsoundkit/keymap'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import { keysFor, labelFor } from './keys.js'

const shared = (action: keyof KeyMap): readonly [string, string] => [
  keysFor(action),
  labelFor(action),
]

/**
Every key, grouped. The keys tDrums shares with tPiano and tBand come from
the shared key map (keys.ts). The `--help` text lists them too.
*/
export const HELP_SECTIONS: ReadonlyArray<
  readonly [string, ReadonlyArray<readonly [string, string]>]
> = [
  [
    'Play',
    [
      ['QWER ASDF ZXCV', 'play (Shift: accent)'],
      shared('playStop'),
      shared('record'),
      ['I', 'count-in on / off'],
      [`${keysFor('tempoDown')} ${keysFor('tempoUp')}`, 'tempo (Shift: ±5)'],
      shared('tapTempo'),
      [`G  ${keysFor('click')}  N`, 'swing, click, repeat'],
      ['[ ]', 'previous / next kit'],
      ['J  Shift+J', 'song: add / drop last'],
      ['K  Shift+K', 'play song / clear it'],
    ],
  ],
  [
    'Pattern',
    [
      ['1–8', 'switch pattern'],
      ['Shift+1–8', 'copy this pattern there'],
      ['Arrows', 'move (Shift ←→: a beat)'],
      ['. ,', 'step on/off, accent'],
      ["; '", 'chance, ratchet (Shift: back)'],
      ['L  Shift+L', 'longer / shorter'],
      ['< >', 'shift the row a step'],
      ['|', 'end the row here (again: whole)'],
      ['Shift+P  P', 'copy / paste the row'],
      ['H  Shift+H', 'spread more / fewer hits'],
      ['M', 'mute the row'],
      shared('clear'),
      ['U  Y', `undo / redo (${keysFor('takeBackNote')}: last hit)`],
    ],
  ],
  [
    'Screens',
    [
      ['Tab  Shift+Tab', 'next / previous screen'],
      [', .', 'sound value (Shift: ×4)'],
      [', . on sample', 'a WAV from this folder'],
      shared('exportMidi'),
      shared('silence'),
      shared('help'),
      shared('suspend'),
      shared('quit'),
    ],
  ],
]

export type HelpProps = {
  readonly width: number
  readonly height: number
  readonly modeText: string
  /**
  How the link to the other apps stands, with `--sync`.
  */
  readonly syncText?: string
}

type Row = {
  readonly title?: string
  readonly key?: string
  readonly what?: string
}

const COLUMN = 38

/**
Lays the groups out in as many columns as fit, top to bottom. A group moves
to the next column rather than start on its last lines, and when even the
last column runs out the final line points to `--help`. Exported for tests.
*/
export const helpColumns = (
  width: number,
  height: number
): { columns: Row[][]; clipped: boolean } => {
  const count = Math.max(1, Math.min(3, Math.floor(width / COLUMN)))
  const columns: Row[][] = [[]]
  let clipped = false
  const room = () => height - columns.at(-1)!.length
  const add = (row: Row) => {
    if (room() <= 0) {
      if (columns.length === count) {
        clipped = true
        return
      }

      columns.push([])
    }

    columns.at(-1)!.push(row)
  }

  for (const [title, keys] of HELP_SECTIONS) {
    const current = columns.at(-1)!
    if (current.length > 0) {
      // Each group gets its own column while there are columns to spare,
      // and never starts with only a line or two left.
      if (columns.length < count) {
        columns.push([])
      } else if (room() >= 4) {
        add({})
      } else {
        clipped = true
        break
      }
    }

    add({ title })
    for (const [key, what] of keys) {
      add({ key, what })
    }
  }

  if (clipped) {
    const last = columns.at(-1)!
    const more = { what: '… more keys in tdrums --help' }
    if (room() > 0) {
      last.push(more)
    } else {
      last[last.length - 1] = more
    }
  }

  return { columns, clipped }
}

/**
Every key, in as many columns as the window allows.
*/
export default function Help({ width, height, modeText, syncText }: HelpProps) {
  // The last lines say how key releases are being read, and how sync stands.
  const { columns } = helpColumns(
    width,
    height - (syncText === undefined ? 1 : 2)
  )
  const columnWidth = Math.floor(width / Math.max(1, columns.length))
  return (
    <Box flexDirection="column">
      <Box>
        {columns.map((rows, index) => (
          <Box key={index} flexDirection="column" width={columnWidth}>
            {rows.map((row, line) => (
              <Text key={line} wrap="truncate-end">
                {row.title === undefined ? null : <Text bold>{row.title}</Text>}
                {row.key === undefined ? null : (
                  <Text bold color="redBright">
                    {row.key.padEnd(14)}
                  </Text>
                )}
                {row.what === undefined ? (
                  row.title === undefined ? (
                    ' '
                  ) : null
                ) : (
                  <Text dimColor={row.key === undefined}>
                    {row.key === undefined ? row.what : ` ${row.what}`}
                  </Text>
                )}
              </Text>
            ))}
          </Box>
        ))}
      </Box>
      <Text dimColor wrap="truncate-end">
        Key release: {modeText}
      </Text>
      {syncText === undefined ? null : (
        <Text dimColor wrap="truncate-end">
          {syncText}; tempo changes reach every app
        </Text>
      )}
    </Box>
  )
}
