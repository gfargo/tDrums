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
} from '@gfargo/tsoundkit/ink'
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
      ["; '  Shift", 'chance, ratchet / back'],
      ['L  Shift+L', 'longer / shorter'],
      ['< >', 'shift the row a step'],
      ['|', 'end the row (again: all)'],
      ['Shift+P  P', 'copy / paste the row'],
      ['H  Shift+H', 'spread more / fewer hits'],
      ['M', 'mute the row'],
      shared('clear'),
      [`U  Y  ${keysFor('takeBackNote')}`, 'undo / redo / last hit'],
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
  layoutHelp(HELP_SECTIONS, {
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
      sections={HELP_SECTIONS}
      width={width}
      height={height}
      keyColor="redBright"
      keyRelease={mode}
      notes={helpNotes(syncText)}
      page={page}
    />
  )
}
