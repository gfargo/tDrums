import React from 'react'
import { noColor } from '@gfargo/tsoundkit/terminal'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import { PADS, type PadId } from '../drums/pads.js'
import type { PadSettings } from '../drums/sounds.js'
import { FAMILY_BRIGHT, FAMILY_COLOR } from './theme.js'

export const SOUND_PARAMETERS = ['level', 'pan', 'tune', 'decay'] as const
export type SoundParameter = (typeof SOUND_PARAMETERS)[number]

export const PARAMETER_STEP: Record<SoundParameter, number> = {
  level: 0.05,
  pan: 0.1,
  tune: 1,
  decay: 0.05,
}

const bar = (fraction: number, width = 8) => {
  const filled = Math.round(Math.max(0, Math.min(1, fraction)) * width)
  return '█'.repeat(filled) + '░'.repeat(width - filled)
}

const panText = (pan: number) => {
  const width = 9
  const position = Math.round(((pan + 1) / 2) * (width - 1))
  return Array.from({ length: width }, (_, index) =>
    index === position ? '●' : index === (width - 1) / 2 ? '┼' : '─'
  ).join('')
}

/**
Text and bar for one setting, exported for tests.
*/
export const parameterText = (
  parameter: SoundParameter,
  settings: PadSettings
): string => {
  switch (parameter) {
    case 'level': {
      return `${bar(settings.level / 1.5)} ${Math.round(settings.level * 100)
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
      return `${bar((settings.tune + 12) / 24)} ${`${sign}${settings.tune}`.padStart(3)} st`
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
  readonly kitName: string
  /**
  Show only the selected setting, for narrow windows.
  */
  readonly compact?: boolean
  /**
  Leave out the line under the table, for short windows.
  */
  readonly short?: boolean
}

/**
Columns the table needs with every setting shown.
*/
export const SOUNDS_WIDTH = 76

/**
Per-pad sound settings: level, pan, tune and decay.
*/
export default function Sounds({
  settings,
  selected,
  parameter,
  active,
  kitName,
  compact = false,
  short = false,
}: SoundsProps) {
  const shown = compact ? [parameter] : SOUND_PARAMETERS
  return (
    <Box flexDirection="column">
      <Box>
        <Text dimColor>{'  Pad        '}</Text>
        {shown.map((name) => (
          <Text
            key={name}
            bold={name === parameter}
            color={name === parameter ? 'white' : undefined}
            dimColor={name !== parameter}
          >
            {name.padEnd(name === 'pan' ? 15 : 16)}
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
              {pad.key.toUpperCase()}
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
                  color={isCurrent ? 'whiteBright' : undefined}
                  backgroundColor={isCurrent ? 'gray' : undefined}
                  dimColor={!isSelected}
                >
                  {parameterText(name, padSettings).padEnd(
                    name === 'pan' ? 14 : 15
                  ) + ' '}
                </Text>
              )
            })}
          </Box>
        )
      })}
      {short ? null : (
        <Text dimColor wrap="truncate-end">
          {compact
            ? `Kit: ${kitName}. ← → picks the setting.`
            : `Kit: ${kitName}. Changes are saved with your patterns.`}
        </Text>
      )}
    </Box>
  )
}
