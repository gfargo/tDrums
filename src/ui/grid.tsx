import { Box, Text } from 'ink'
import React from 'react'
import { PADS, type PadId } from '../drums/pads.js'
import type { PadSettings } from '../drums/sounds.js'
import {
  getStep,
  STEPS_PER_BEAT,
  type Level,
  type Pattern,
} from '../sequencer/pattern.js'
import { FAMILY_BRIGHT, FAMILY_COLOR } from './theme.js'

const GLYPH: Record<Level, string> = { 0: '··', 1: '░░', 2: '▓▓', 3: '██' }
// Under the cursor a full block would hide the highlight, so smaller marks
// sit on a light background instead.
const CURSOR_GLYPH: Record<Level, string> = {
  0: '··',
  1: '▫▫',
  2: '▪▪',
  3: '■■',
}

export type GridProps = {
  readonly pattern: Pattern
  readonly cursor: { track: number; step: number } | undefined
  readonly playhead: number | undefined
  readonly active: ReadonlySet<number>
  readonly settings: Readonly<Record<PadId, PadSettings>>
  readonly firstStep: number
  readonly steps: number
}

/**
Text for one track's row, exported for tests: `··▓▓··██`.
*/
export const rowText = (
  pattern: Pattern,
  track: number,
  from = 0,
  to = pattern.length
) =>
  Array.from(
    { length: to - from },
    (_, offset) => GLYPH[getStep(pattern, track, from + offset)]
  ).join(' ')

/**
The step sequencer: one row per pad, one column per step.
*/
export default function Grid({
  pattern,
  cursor,
  playhead,
  active,
  settings,
  firstStep,
  steps,
}: GridProps) {
  const last = Math.min(pattern.length, firstStep + steps)
  const columns = Array.from(
    { length: last - firstStep },
    (_, index) => firstStep + index
  )
  return (
    <Box flexDirection="column">
      <Box>
        <Text dimColor>{' '.repeat(11)}</Text>
        {columns.map((step) => (
          <Text
            key={step}
            dimColor={step !== playhead}
            color={step === playhead ? 'white' : undefined}
          >
            {step !== firstStep && step % STEPS_PER_BEAT === 0 ? '│' : ' '}
            {step % STEPS_PER_BEAT === 0
              ? String(step / STEPS_PER_BEAT + 1).padEnd(2)
              : step === playhead
                ? '▼ '
                : '  '}
          </Text>
        ))}
      </Box>
      {PADS.map((pad, track) => {
        const color = FAMILY_COLOR[pad.family]
        const { mute } = settings[pad.id]
        const isCursorRow = cursor?.track === track
        return (
          <Box key={pad.id}>
            <Text
              color={active.has(track) ? FAMILY_BRIGHT[pad.family] : color}
              bold={isCursorRow || active.has(track)}
              inverse={active.has(track)}
            >
              {pad.key.toUpperCase()}
            </Text>
            <Text bold={isCursorRow} dimColor={mute} strikethrough={mute}>
              {' ' + pad.name.padEnd(9).slice(0, 9)}
            </Text>
            {columns.map((step) => {
              const level = getStep(pattern, track, step)
              const isCursor = isCursorRow && cursor?.step === step
              const isPlayhead = step === playhead
              let cellColor: string | undefined
              if (level > 0) {
                cellColor = level === 3 ? FAMILY_BRIGHT[pad.family] : color
              } else if (isPlayhead) {
                cellColor = 'white'
              }

              return (
                <Text key={step}>
                  <Text dimColor>
                    {step !== firstStep && step % STEPS_PER_BEAT === 0
                      ? '│'
                      : ' '}
                  </Text>
                  {isCursor ? (
                    <Text
                      bold
                      color={level > 0 ? color : 'black'}
                      backgroundColor="whiteBright"
                    >
                      {CURSOR_GLYPH[level]}
                    </Text>
                  ) : (
                    <Text
                      color={cellColor}
                      dimColor={(level === 0 && !isPlayhead) || mute}
                      bold={level === 3 || isPlayhead}
                    >
                      {GLYPH[level]}
                    </Text>
                  )}
                </Text>
              )
            })}
          </Box>
        )
      })}
    </Box>
  )
}
