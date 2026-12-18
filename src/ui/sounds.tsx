import path from 'node:path'
import React from 'react'
import { noColor } from '@gfargo/tsoundkit/terminal'
import { cellWidth, fitCells, truncateCells } from '@gfargo/tsoundkit/text'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import { PADS, padKey, type PadId } from '../drums/pads.js'
import type { PadSettings } from '../drums/sounds.js'
import { FAMILY_BRIGHT, FAMILY_COLOR, ink, paper } from './theme.js'

export const NUMBER_PARAMETERS = ['level', 'pan', 'tune', 'decay'] as const
export type NumberParameter = (typeof NUMBER_PARAMETERS)[number]

/**
The settings ← → pick from: the numbers, then the pad's own sample.
*/
export const SOUND_PARAMETERS = [...NUMBER_PARAMETERS, 'sample'] as const
export type SoundParameter = (typeof SOUND_PARAMETERS)[number]

export const PARAMETER_STEP: Record<NumberParameter, number> = {
  level: 0.05,
  pan: 0.1,
  tune: 1,
  decay: 0.05,
}

const bar = (fraction: number, width = 10) => {
  const filled = Math.round(Math.max(0, Math.min(1, fraction)) * width)
  return '█'.repeat(filled) + '░'.repeat(width - filled)
}

// Cells for 0 to 100%, and for the room above it (to 150%).
const UNITY_CELLS = 6
const BOOST_CELLS = 3

/**
Level, with a tick at 100%: full up to the tick is the pad's normal level,
and the dotted cells after it are the room to boost it to 150%.
*/
const levelBar = (level: number) => {
  // Short of 100% never looks full, and anything over it shows.
  const below =
    level >= 1
      ? UNITY_CELLS
      : Math.min(
          UNITY_CELLS - 1,
          Math.max(level > 0 ? 1 : 0, Math.round(level * UNITY_CELLS))
        )
  const above =
    level > 1
      ? Math.min(
          BOOST_CELLS,
          Math.max(1, Math.round((level - 1) * 2 * BOOST_CELLS))
        )
      : 0
  return (
    '█'.repeat(below) +
    '░'.repeat(UNITY_CELLS - below) +
    '│' +
    '█'.repeat(above) +
    '·'.repeat(BOOST_CELLS - above)
  )
}

// Cells on each side of the tune bar's centre, three semitones each.
const TUNE_SIDE = 4

/**
Tune, filled out from a centre tick: empty at 0, down to the left, up to
the right.
*/
const tuneBar = (tune: number) => {
  const cells = Math.min(TUNE_SIDE, Math.ceil(Math.abs(tune) / 3))
  const side = (filled: number) =>
    '█'.repeat(filled) + '░'.repeat(TUNE_SIDE - filled)
  return (
    [...side(tune < 0 ? cells : 0)].toReversed().join('') +
    '│' +
    side(tune > 0 ? cells : 0)
  )
}

const panText = (pan: number) => {
  const width = 9
  const position = Math.round(((pan + 1) / 2) * (width - 1))
  return Array.from({ length: width }, (_, index) =>
    index === position ? '●' : index === (width - 1) / 2 ? '┼' : '─'
  ).join('')
}

const SAMPLE_NAME = 14

/**
A file name cut to fit, keeping its end out of the way: `long-name-of…`.
*/
export const shortName = (file: string, width = SAMPLE_NAME): string =>
  // In cells, so a name in a wide script is cut where it fits.
  truncateCells(path.basename(file), width)

/**
Text and bar for one setting, exported for tests. A pad whose sample is
missing plays the kit's sound, and says so.
*/
export const parameterText = (
  parameter: SoundParameter,
  settings: PadSettings,
  missing = false
): string => {
  switch (parameter) {
    case 'sample': {
      if (settings.sample === undefined) {
        return 'kit'
      }

      return missing
        ? `✗ ${shortName(settings.sample, SAMPLE_NAME - 2)}`
        : shortName(settings.sample)
    }

    case 'level': {
      return `${levelBar(settings.level)} ${Math.round(settings.level * 100)
        .toString()
        .padStart(3)}%`
    }

    case 'pan': {
      const side =
        Math.abs(settings.pan) < 0.05
          ? '  C'
          : `${settings.pan < 0 ? 'L' : 'R'}${Math.round(
              Math.abs(settings.pan) * 100
            )
              .toString()
              .padStart(2)}`
      return `${panText(settings.pan)} ${side.padStart(3)}`
    }

    case 'tune': {
      const sign = settings.tune > 0 ? '+' : ''
      return `${tuneBar(settings.tune)} ${`${sign}${settings.tune}`.padStart(3)} st`
    }

    case 'decay': {
      return `${bar(settings.decay)} ${Math.round(settings.decay * 100)
        .toString()
        .padStart(3)}%`
    }
  }
}

export type SoundsProps = {
  readonly settings: Readonly<Record<PadId, PadSettings>>
  readonly selected: number
  readonly parameter: SoundParameter
  readonly active: ReadonlySet<number>
  /**
  Pads whose own sample is missing.
  */
  readonly missing?: ReadonlySet<PadId>
  /**
  What the selected pad can play, for the line under the table while the
  sample is being picked: the kit's sound (undefined), then the folder's
  WAV files.
  */
  readonly choices?: ReadonlyArray<string | undefined>
  /**
  Files among the choices that can't be used, marked with ✗.
  */
  readonly unusable?: ReadonlySet<string>
  /**
  Columns the line under the table may use.
  */
  readonly width?: number
  /**
  Show only the selected setting, for narrow windows.
  */
  readonly compact?: boolean
  /**
  Leave out the sample column (it shows on its own while picked), for
  windows too narrow for it.
  */
  readonly noSampleColumn?: boolean
  /**
  Leave out the line under the table, for short windows.
  */
  readonly short?: boolean
}

// Each setting's column, with a space after it.
const COLUMN: Record<SoundParameter, number> = {
  level: 16,
  pan: 15,
  tune: 17,
  decay: 16,
  sample: SAMPLE_NAME + 1,
}

/**
Columns the table needs with every setting shown: the pad, then each
setting.
*/
export const SOUNDS_WIDTH =
  13 + Object.values(COLUMN).reduce((total, width) => total + width, 0)

/**
Columns the table needs with the numbers shown, but not the sample.
*/
export const NUMBERS_WIDTH = SOUNDS_WIDTH - COLUMN.sample

const NO_FILES: ReadonlySet<string> = new Set()

/**
The part of the choices that fits in `width` columns around the current
one, as names, with marks where more are left out. Exported for tests.
*/
export const choiceStrip = (
  choices: ReadonlyArray<string | undefined>,
  current: string | undefined,
  width: number,
  unusable: ReadonlySet<string> = NO_FILES
): Array<{ text: string; current: boolean }> => {
  const names = choices.map((choice) =>
    choice === undefined
      ? 'kit'
      : `${unusable.has(choice) ? '✗ ' : ''}${shortName(choice, 24)}`
  )
  const at = Math.max(0, choices.indexOf(current))
  let first = at
  let last = at
  // Names and the two spaces between them, leaving room for the padding
  // round the current one and the marks at each end.
  let used = cellWidth(names[at]!)
  const fits = (name: string) => used + cellWidth(name) + 2 <= width - 8
  // Take a name from each side in turn, so the choice stays near the
  // middle.
  let fromBefore = true
  for (;;) {
    const before = names[first - 1]
    const after = names[last + 1]
    const takeBefore = before !== undefined && fits(before)
    const takeAfter = after !== undefined && fits(after)
    if (takeBefore && (fromBefore || !takeAfter)) {
      first--
      used += cellWidth(before) + 2
    } else if (takeAfter) {
      last++
      used += cellWidth(after) + 2
    } else {
      break
    }

    fromBefore = !fromBefore
  }

  return [
    ...(first > 0 ? [{ text: '…', current: false }] : []),
    ...names
      .slice(first, last + 1)
      .map((text, index) => ({ text, current: first + index === at })),
    ...(last < names.length - 1 ? [{ text: '…', current: false }] : []),
  ]
}

const NO_PADS: ReadonlySet<PadId> = new Set()
const KIT_ONLY: ReadonlyArray<string | undefined> = [undefined]

/**
Per-pad sound settings: level, pan, tune and decay.
*/
export default function Sounds({
  settings,
  selected,
  parameter,
  active,
  missing = NO_PADS,
  choices = KIT_ONLY,
  unusable = NO_FILES,
  width = SOUNDS_WIDTH,
  compact = false,
  noSampleColumn = false,
  short = false,
}: SoundsProps) {
  let shown: readonly SoundParameter[] = SOUND_PARAMETERS
  if (compact || (noSampleColumn && parameter === 'sample')) {
    shown = [parameter]
  } else if (noSampleColumn) {
    shown = NUMBER_PARAMETERS
  }

  const selectedPad = PADS[selected]!
  const selectedSample = settings[selectedPad.id].sample
  return (
    <Box flexDirection="column">
      <Box>
        <Text dimColor>{'  Pad        '}</Text>
        {shown.map((name) => (
          <Text
            key={name}
            bold={name === parameter}
            color={name === parameter ? ink('white') : undefined}
            dimColor={name !== parameter}
          >
            {name.padEnd(COLUMN[name])}
          </Text>
        ))}
      </Box>
      {PADS.map((pad, track) => {
        const isSelected = track === selected
        const padSettings = settings[pad.id]
        return (
          <Box key={pad.id}>
            <Text
              bold
              color={
                active.has(track)
                  ? FAMILY_BRIGHT[pad.family]
                  : FAMILY_COLOR[pad.family]
              }
              inverse={active.has(track)}
            >
              {padKey(track).toUpperCase()}
            </Text>
            <Text bold={isSelected} dimColor={padSettings.mute}>
              {` ${pad.name.padEnd(9).slice(0, 9)}${padSettings.mute ? 'M' : ' '} `}
            </Text>
            {shown.map((name) => {
              const isCurrent = isSelected && name === parameter
              return (
                <Text
                  key={name}
                  bold={isCurrent}
                  inverse={isCurrent && noColor}
                  color={isCurrent ? ink('whiteBright') : undefined}
                  backgroundColor={isCurrent ? paper('gray') : undefined}
                  dimColor={!isSelected}
                >
                  {fitCells(
                    parameterText(name, padSettings, missing.has(pad.id)),
                    COLUMN[name] - 1
                  ) + ' '}
                </Text>
              )
            })}
          </Box>
        )
      })}
      {short ? null : parameter === 'sample' ? (
        <SampleLine
          choices={choices}
          current={selectedSample}
          missing={missing.has(selectedPad.id)}
          unusable={unusable}
          width={width}
        />
      ) : (
        <Text dimColor wrap="truncate-end">
          {/* The header names the kit. */}
          {compact
            ? '← → picks the setting.'
            : 'Changes are saved with your patterns.'}
        </Text>
      )}
    </Box>
  )
}

const STRIP_LABEL = ', . pick: '

/**
The line under the table while a pad's sample is picked: the WAV files
around the pad's choice, or why there's nothing to pick.
*/
function SampleLine({
  choices,
  current,
  missing,
  unusable,
  width,
}: {
  readonly choices: ReadonlyArray<string | undefined>
  readonly current: string | undefined
  readonly missing: boolean
  readonly unusable: ReadonlySet<string>
  readonly width: number
}) {
  if (missing && current !== undefined) {
    return (
      <Text color={ink('yellow')} wrap="truncate-end">
        {`Can't find ${current}; , . picks another.`}
      </Text>
    )
  }

  if (choices.length < 2) {
    return (
      <Text dimColor wrap="truncate-end">
        No WAV files in this folder. Start tDrums where your samples are.
      </Text>
    )
  }

  return (
    <Text wrap="truncate-end">
      <Text dimColor>{STRIP_LABEL}</Text>
      {choiceStrip(choices, current, width - STRIP_LABEL.length, unusable).map(
        (item, index) => (
          // The strip never repeats a position.
          <Text key={index}>
            {index > 0 ? '  ' : ''}
            <Text
              bold={item.current}
              inverse={item.current}
              dimColor={!item.current}
            >
              {item.current ? ` ${item.text} ` : item.text}
            </Text>
          </Text>
        )
      )}
    </Text>
  )
}
