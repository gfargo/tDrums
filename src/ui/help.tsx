import React from 'react'
import type { InputMode } from '@gfargo/tsoundkit/key-tracker'
import { appHelp, syncNote, type AppHelp } from '@gfargo/tsoundkit/app-help'
import type { KeyMap } from '@gfargo/tsoundkit/keymap'
import { HelpScreen, type HelpLayout } from '@gfargo/tsoundkit/ink'
import { padKeyRows } from '../drums/pads.js'
import { KEYS, keysFor, labelFor } from './keys.js'
import { ink } from './theme.js'

// The pad keys before a padKeys setting moves them.
const DEFAULT_PAD_ROWS = 'QWER ASDF ZXCV'

/**
The help as it stands: the pad row shows the keys the pads are on now.
*/
const currentSections = () => {
  const rows = padKeyRows()
  return helpSections().map(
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
Every key, grouped, with the keys as they are now (the keys setting can
move the shared ones). The keys tDrums shares with the other apps come from
the shared key map (keys.ts). The `--help` text lists them too.
*/
export const helpSections = (): ReadonlyArray<
  readonly [string, ReadonlyArray<readonly [string, string]>]
> => [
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
      shared('sampleSets'),
      ['J  Shift+J', 'song: add / drop last'],
      ['K  Shift+K', 'song: play / clear (twice)'],
    ],
  ],
  [
    'Pattern',
    [
      ['1–8', 'switch pattern'],
      ['Shift+1–8', 'copy this pattern there'],
      ['Arrows', 'move (Shift ←→: a beat)'],
      ['.', 'add a hit / take it out'],
      [',', 'accent, then ghost, off'],
      ["; '  Shift", 'chance, ratchet / back'],
      ['L  Shift+L', 'longer / shorter'],
      ['< >', 'shift the row a step'],
      ['|', 'end the row (again: all)'],
      ['Shift+P  P', 'copy / paste the row'],
      ['H  Shift+H', 'spread more / fewer hits'],
      ['M', 'mute the row'],
      ['\\', 'clear (press twice)'],
      ['U  Y', 'undo / redo'],
      ['Backspace', 'take back a hit or clear'],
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
What a MIDI device does here, under the help's keys.
*/
const midiNote = (devices: readonly string[]): string =>
  `MIDI: ${devices.join(', ')} ${devices.length === 1 ? 'plays' : 'play'} the pads by General MIDI drum note (36 kick, 38 snare, 42 hat), as hard as you hit. Its transport buttons work the pattern.`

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
  /**
  The MIDI devices that play the pads, by name.
  */
  readonly midi?: readonly string[]
  /**
  Problems still standing, such as those from start-up, so they can be
  read again after they were dismissed.
  */
  readonly problems?: readonly string[]
  /**
  The page shown: the keys turn it (see `Controls`), so nothing behind the
  help acts on them.
  */
  readonly page?: number
}

/**
The help in this much room, from tSoundKit's `appHelp`: its pages, what to
give `HelpScreen` on a page, and the footer while it is open.
*/
export const helpOf = (props: HelpProps): AppHelp =>
  appHelp({
    sections: currentSections(),
    width: props.width,
    height: props.height,
    problems: props.problems,
    notes:
      props.midi === undefined || props.midi.length === 0
        ? []
        : [midiNote(props.midi)],
    sync: props.syncText === undefined ? undefined : syncNote(props.syncText),
    keyRelease: props.mode,
    keyColor: ink('redBright'),
    keys: KEYS,
  })

/**
How the help is laid out in this much room: its columns and pages.
*/
export const helpLayout = (props: HelpProps): HelpLayout => helpOf(props).layout

/**
Every key, in as many columns as fit, on as many pages as the height needs.
↑ ↓ Page Up and Page Down turn the pages while it is open (see
`Controls`), and the notes come on the last page.
*/
export default function Help(props: HelpProps) {
  return <HelpScreen {...helpOf(props).screen(props.page ?? 0)} />
}
