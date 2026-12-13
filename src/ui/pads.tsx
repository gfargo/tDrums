import React from 'react'
import { noColor } from '@gfargo/tsoundkit/terminal'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import { PAD_ROWS, PADS, padIndex, type PadId } from '../drums/pads.js'
import type { PadSettings } from '../drums/sounds.js'
import {
  getStep,
  rowStep,
  STEPS_PER_BEAT,
  type Pattern,
} from '../sequencer/pattern.js'
import { isPastEnd, isRowPlayhead, stepGlyph } from './grid.js'
import { FAMILY_BRIGHT, FAMILY_COLOR } from './theme.js'

/**
The part of the pattern each pad shows its row of.
*/
export type PadRows = {
  readonly pattern: Pattern
  readonly firstStep: number
  readonly steps: number
  readonly playhead: number | undefined
}

export type PadsProps = {
  readonly active: ReadonlySet<number>
  readonly selected: number
  readonly settings: Readonly<Record<PadId, PadSettings>>
  /**
  Pad width in columns, including the border.
  */
  readonly width?: number
  readonly compact?: boolean
  /**
  Show each pad's row of the pattern on its second line. Leave out when the
  pads are too narrow or short for it.
  */
  readonly rows?: PadRows
}

/**
Text for a pad's row: one column a step, a space between beats. Exported
for tests.
*/
export const padRowText = (
  pattern: Pattern,
  track: number,
  firstStep: number,
  steps: number
): string => {
  const last = Math.min(pattern.length, firstStep + steps)
  let text = ''
  for (let step = firstStep; step < last; step++) {
    if (step > firstStep && step % STEPS_PER_BEAT === 0) {
      text += ' '
    }

    text += stepGlyph(pattern, track, step, { narrow: true })
  }

  return text
}

type PadRowProps = {
  readonly rows: PadRows
  readonly track: number
  readonly lit: boolean
  readonly muted: boolean
}

/**
A pad's row of the pattern, with the step the row is playing in reverse
video. Steps past a short row's end are dimmed.
*/
const PadRow = ({ rows, track, lit, muted }: PadRowProps) => {
  const { pattern, firstStep, steps, playhead } = rows
  const { family } = PADS[track]!
  const last = Math.min(pattern.length, firstStep + steps)
  return (
    <Text wrap="truncate-end">
      {Array.from({ length: last - firstStep }, (_, offset) => {
        const step = firstStep + offset
        // Past a short row's end, dimmed: the steps it repeats there.
        const past = isPastEnd(pattern, track, step)
        const level = getStep(pattern, track, rowStep(pattern, track, step))
        const isPlayhead = isRowPlayhead(pattern, track, step, playhead)
        let color: string | undefined
        if (lit) {
          color = 'black'
        } else if (level > 0) {
          color = level === 3 ? FAMILY_BRIGHT[family] : FAMILY_COLOR[family]
        }

        return (
          <Text key={step}>
            {offset > 0 && step % STEPS_PER_BEAT === 0 ? ' ' : ''}
            <Text
              color={color}
              bold={!past && (level === 3 || isPlayhead)}
              dimColor={!lit && (level === 0 || muted || past)}
              inverse={isPlayhead}
            >
              {stepGlyph(pattern, track, step, { narrow: true })}
            </Text>
          </Text>
        )
      })}
    </Text>
  )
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
  rows,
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
                    {padLabel(
                      id,
                      room,
                      mute && (compact || rows !== undefined)
                    )}
                  </Text>
                </Box>
                {compact ? null : rows === undefined ? (
                  <Text color={lit ? 'black' : 'gray'}>
                    {mute ? 'muted' : ' '}
                  </Text>
                ) : (
                  <PadRow rows={rows} track={track} lit={lit} muted={mute} />
                )}
              </Box>
            )
          })}
        </Box>
      ))}
    </Box>
  )
}
