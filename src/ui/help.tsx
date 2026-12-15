import { useInput } from 'ink'
import React, { useState } from 'react'
import type { InputMode } from '@gfargo/tsoundkit/key-tracker'
import type { KeyMap } from '@gfargo/tsoundkit/keymap'
import {
  HelpScreen,
  helpPageStep,
  KEY_RELEASE_TEXT,
  layoutHelp,
  type HelpLayout,
  type HelpPageKeys,
} from '@gfargo/tsoundkit/ink'
import { padKeyRows } from '../drums/pads.js'
import { keysFor, labelFor } from './keys.js'
import { ink } from './theme.js'

// The pad keys before a padKeys setting moves them.
const DEFAULT_PAD_ROWS = 'QWER ASDF ZXCV'

/**
The help as it stands: the pad row shows the keys the pads are on now.
*/
const currentSections = () => {
  const rows = padKeyRows()
  return HELP_SECTIONS.map(
    ([title, keys]) =>
      [
        title,
        keys.map(([key, what]) =>
          key === DEFAULT_PAD_ROWS
            ? ([rows, what] as const)
            : ([key, what] as const)
        ),
      ] as const
  )
}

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
      [DEFAULT_PAD_ROWS, 'play (Shift: accent)'],
      shared('playStop'),
      shared('record'),
      ['I', 'count-in on / off'],
      [`${keysFor('tempoDown')} ${keysFor('tempoUp')}`, 'tempo (Shift: ±5)'],
      shared('tapTempo'),
      [`G  ${keysFor('click')}  N`, 'swing, click, repeat'],
      ['[ ]', 'previous / next kit'],
      ['`', 'load a sample set'],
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
      ["; '  Shift", 'chance, ratchet / back'],
      ['L  Shift+L', 'longer / shorter'],
      ['< >', 'shift the row a step'],
      ['|', 'end the row (again: all)'],
      ['Shift+P  P', 'copy / paste the row'],
      ['H  Shift+H', 'spread more / fewer hits'],
      ['M', 'mute the row'],
      shared('clear'),
      ['U  Y', 'undo / redo'],
      // Shift+U takes back a hit too, but Backspace is the key to learn.
      ['Backspace', 'take back the last hit'],
      shared('bringBack'),
    ],
  ],
  [
    'Screens',
    [
      ['Tab  Shift+Tab', 'next / previous screen'],
      [', .', 'change sound (Shift: ×4)'],
      shared('exportMidi'),
      shared('silence'),
      shared('help'),
      shared('suspend'),
      shared('quit'),
    ],
  ],
]

/**
The keys the help's page line names, back then on: the ones that turn its
pages, not the ↑ ↓ it would name by default, which move the cursor here.
*/
export const HELP_PAGE_KEYS: HelpPageKeys = ['PgUp', 'PgDn']

export type HelpProps = {
  readonly width: number
  readonly height: number
  /**
  How key releases are being read.
  */
  readonly mode: InputMode
  /**
  How the link to the other apps stands, with `--sync`.
  */
  readonly syncText?: string
}

const helpNotes = (syncText: string | undefined): string[] =>
  syncText === undefined ? [] : [`${syncText}; tempo changes reach every app`]

/**
How the help is laid out in this much room: its columns and pages. The app
uses it to say when there are more pages.
*/
export const helpLayout = ({
  width,
  height,
  mode,
  syncText,
}: HelpProps): HelpLayout =>
  layoutHelp(currentSections(), {
    width,
    height,
    notes: [...helpNotes(syncText), KEY_RELEASE_TEXT[mode]],
  })

/**
Every key, in as many columns as fit, on as many pages as the height needs.
The arrows move the cursor even while the help is open, so only Page Up and
Page Down turn its pages.
*/
export default function Help(props: HelpProps) {
  const { width, height, mode, syncText } = props
  const pages = helpLayout(props).pages.length
  const [page, setPage] = useState(0)
  useInput(
    (_input, key) => {
      // ↑ ↓ stay with the cursor.
      const step = key.pageUp || key.pageDown ? helpPageStep(key) : 0
      if (step !== 0) {
        // The window may have grown since, leaving fewer pages.
        setPage((previous) =>
          Math.max(0, Math.min(pages - 1, Math.min(previous, pages - 1) + step))
        )
      }
    },
    { isActive: pages > 1 }
  )

  return (
    <HelpScreen
      sections={currentSections()}
      width={width}
      height={height}
      keyColor={ink('redBright')}
      keyRelease={mode}
      notes={helpNotes(syncText)}
      page={page}
      pageKeys={HELP_PAGE_KEYS}
    />
  )
}
