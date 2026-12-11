import { Box, Text } from 'ink'
import React from 'react'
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
The 4 x 3 block of pads, laid out like the keys that play them.
*/
export default function Pads({
  active,
  selected,
  settings,
  width = 14,
  compact = false,
}: PadsProps) {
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
                  <Text bold color={lit ? 'black' : color}>
                    {pad.key.toUpperCase()}
                  </Text>
                  <Text
                    bold={lit}
                    color={lit ? 'black' : undefined}
                    dimColor={mute && !lit}
                    strikethrough={mute}
                  >
                    {width < 12 ? pad.short : pad.name}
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
