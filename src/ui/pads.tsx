import React from 'react'
import { noColor } from '@gfargo/tsoundkit/terminal'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import { PAD_ROWS, PADS, padIndex, type PadId } from '../drums/pads.js'
import type { PadSettings } from '../drums/sounds.js'
import { FAMILY_BRIGHT, FAMILY_COLOR } from './theme.js'

export type PadsProps = {
  readonly active: ReadonlySet<number>
  readonly selected: number
  readonly settings: Readonly<Record<PadId, PadSettings>>
  /**
  Pad width in columns, including the border.
  */
  readonly width?: number
  readonly compact?: boolean
}

/**
Middle-length names, for pads too narrow for the full one.
*/
const MEDIUM_NAME: Partial<Record<PadId, string>> = {
  openHat: 'Open',
  lowTom: 'LoTom',
  midTom: 'MdTom',
  highTom: 'HiTom',
  cowbell: 'Bell',
}

/**
The longest name for a pad that fits in `room` columns, with an `M` after it
when the pad is muted and there is no second line to say so. Exported for
tests.
*/
export const padLabel = (id: PadId, room: number, muted: boolean): string => {
  const pad = PADS[padIndex(id)]!
  const suffix = muted ? ' M' : ''
  for (const name of [pad.name, MEDIUM_NAME[id], pad.short]) {
    if (name !== undefined && name.length + suffix.length <= room) {
      return name + suffix
    }
  }

  return pad.short.slice(0, Math.max(1, room))
}

/**
The 4 x 3 block of pads, laid out like the keys that play them.
*/
export default function Pads({
  active,
  selected,
  settings,
  width = 14,
  compact = false,
}: PadsProps) {
  // Inside the border and padding, after the key letter and a space.
  const room = width - 4 - 2
  return (
    <Box flexDirection="column">
      {PAD_ROWS.map((row, rowIndex) => (
        <Box key={rowIndex} gap={1}>
          {row.map((id) => {
            const track = padIndex(id)
            const pad = PADS[track]!
            const lit = active.has(track)
            const { mute } = settings[id]
            const color = FAMILY_COLOR[pad.family]
            return (
              <Box
                key={id}
                width={width}
                height={compact ? 3 : 4}
                borderStyle={track === selected ? 'bold' : 'round'}
                borderColor={lit ? FAMILY_BRIGHT[pad.family] : color}
                backgroundColor={lit ? color : undefined}
                flexDirection="column"
                paddingX={1}
              >
                <Box justifyContent="space-between">
                  <Text
                    bold
                    inverse={lit && noColor}
                    color={lit ? 'black' : color}
                  >
                    {pad.key.toUpperCase()}
                  </Text>
                  <Text
                    bold={lit}
                    inverse={lit && noColor}
                    color={lit ? 'black' : undefined}
                    dimColor={mute && !lit}
                    wrap="truncate-end"
                  >
                    {padLabel(id, room, mute && compact)}
                  </Text>
                </Box>
                {compact ? null : (
                  <Text color={lit ? 'black' : 'gray'}>
                    {mute ? 'muted' : ' '}
                  </Text>
                )}
              </Box>
            )
          })}
        </Box>
      ))}
    </Box>
  )
}
