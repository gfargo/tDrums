import React from 'react'
import { noColor } from '@gfargo/tsoundkit/terminal'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import { PADS, type PadId } from '../drums/pads.js'
import type { PadSettings } from '../drums/sounds.js'
import {
  getChance,
  getRatchet,
  getStep,
  rowLength,
  rowStep,
  STEPS_PER_BEAT,
  type Chance,
  type Level,
  type Pattern,
} from '../sequencer/pattern.js'
import { FAMILY_BRIGHT, FAMILY_COLOR } from './theme.js'

const GLYPH: Record<Level, string> = { 0: '··', 1: '░░', 2: '▓▓', 3: '██' }
// One column per step, for narrow windows.
export const NARROW_GLYPH: Record<Level, string> = {
  0: '·',
  1: '░',
  2: '▓',
  3: '█',
}
const NARROW_CURSOR_GLYPH: Record<Level, string> = {
  0: '·',
  1: '▫',
  2: '▪',
  3: '■',
}

// Under the cursor a full block would hide the highlight, so smaller marks
// sit on a light background instead.
const CURSOR_GLYPH: Record<Level, string> = {
  0: '··',
  1: '▫▫',
  2: '▪▪',
  3: '■■',
}

const CHANCE_MARK: Record<Chance, string> = {
  100: '',
  75: '¾',
  50: '½',
  25: '¼',
}

/**
How a step draws: its level's glyph, with a ratchet's count (2 to 4) and a
chance's fraction (¾ ½ ¼) in place of part of it, so `▓3` is three quick
hits and `▓½` plays half the time. One-column cells have room for one mark,
so the ratchet wins. Past a short row's end a step shows what the row
repeats there, and is blank where that's off, so the row's end shows
without colour too. Exported for tests.
*/
export const stepGlyph = (
  pattern: Pattern,
  track: number,
  at: number,
  {
    narrow = false,
    cursor = false,
  }: { readonly narrow?: boolean; readonly cursor?: boolean } = {}
): string => {
  const step = rowStep(pattern, track, at)
  const level = getStep(pattern, track, step)
  if (level === 0 && !cursor && isPastEnd(pattern, track, at)) {
    return narrow ? ' ' : '  '
  }

  const glyph = (
    narrow
      ? cursor
        ? NARROW_CURSOR_GLYPH
        : NARROW_GLYPH
      : cursor
        ? CURSOR_GLYPH
        : GLYPH
  )[level]
  if (level === 0) {
    return glyph
  }

  const ratchet = getRatchet(pattern, track, step)
  const chance = CHANCE_MARK[getChance(pattern, track, step)]
  const count = ratchet > 1 ? String(ratchet) : ''
  const marks = [count, chance].filter((mark) => mark !== '')
  if (narrow) {
    return marks[0] ?? glyph
  }

  if (marks.length === 2) {
    return chance + count
  }

  return glyph.slice(0, 1) + (marks[0] ?? glyph.slice(1))
}

/**
Whether a step is past its row's end, where a short row repeats.
*/
export const isPastEnd = (pattern: Pattern, track: number, step: number) =>
  step >= rowLength(pattern, track) && step < pattern.length

/**
Whether a row plays its own step `step` when the pattern is on `playhead`.
*/
export const isRowPlayhead = (
  pattern: Pattern,
  track: number,
  step: number,
  playhead: number | undefined
) => playhead !== undefined && rowStep(pattern, track, playhead) === step

/**
Columns the grid needs: the pad name, then each step and the bar lines.
*/
export const gridWidth = (steps: number, narrow: boolean): number =>
  narrow
    ? LABEL_WIDTH + 1 + steps + Math.ceil(steps / STEPS_PER_BEAT) - 1
    : LABEL_WIDTH + steps * 3

// The pad's key, its name and a mute mark.
const LABEL_WIDTH = 11

/**
The beat-number row's text over one step: the beat's number on its first
step, ▼ over the playhead. Narrow cells are one column, so beats 10 and up
spill their second digit over the next step.
*/
export const beatLabel = (
  step: number,
  isPlayhead: boolean,
  narrow: boolean
): string => {
  const width = narrow ? 1 : 2
  const beat = String(Math.floor(step / STEPS_PER_BEAT) + 1)
  const offset = step % STEPS_PER_BEAT
  if (offset === 0) {
    return beat.slice(0, width).padEnd(width)
  }

  if (isPlayhead) {
    return '▼'.padEnd(width)
  }

  const spill = offset === 1 && beat.length > width ? beat.slice(width) : ''
  return spill.padEnd(width)
}

export type GridProps = {
  readonly pattern: Pattern
  readonly cursor: { track: number; step: number } | undefined
  readonly playhead: number | undefined
  readonly active: ReadonlySet<number>
  readonly settings: Readonly<Record<PadId, PadSettings>>
  readonly firstStep: number
  readonly steps: number
  /**
  One column per step instead of two, for narrow windows.
  */
  readonly narrow?: boolean
  /**
  Put the steps on screen ("17–32") beside the page marks, for when the
  header has no room to say so.
  */
  readonly showRange?: boolean
}

/**
Which steps a page shows, as "steps 17–32 of 64". Exported for the header.
*/
export const pageText = (firstStep: number, steps: number, length: number) =>
  `steps ${firstStep + 1}–${Math.min(length, firstStep + steps)} of ${length}`

/**
One mark per page of the pattern: ▪ for the page on screen, ▸ for the page
the playhead is on (green while playing), ▫ for the rest. Glyphs carry the
meaning, so it reads the same without colour.
*/
export const pageMarks = (
  length: number,
  steps: number,
  shown: number,
  playhead: number | undefined
): string =>
  Array.from({ length: Math.ceil(length / steps) }, (_, page) => {
    if (page === shown) {
      return '▪'
    }

    return playhead !== undefined && Math.floor(playhead / steps) === page
      ? '▸'
      : '▫'
  }).join('')

export type PageStripProps = {
  readonly length: number
  readonly steps: number
  readonly firstStep: number
  readonly playhead: number | undefined
}

/**
The page marks, coloured: the page on screen bright, the playhead's page
green.
*/
export function PageStrip({
  length,
  steps,
  firstStep,
  playhead,
}: PageStripProps) {
  const shown = Math.floor(firstStep / steps)
  const playing =
    playhead === undefined ? undefined : Math.floor(playhead / steps)
  return (
    <Text>
      {[...pageMarks(length, steps, shown, playhead)].map((mark, page) => (
        <Text
          key={page}
          bold={page === shown || page === playing}
          color={page === playing ? 'greenBright' : undefined}
          dimColor={page !== shown && page !== playing}
        >
          {mark}
        </Text>
      ))}
    </Text>
  )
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
  Array.from({ length: to - from }, (_, offset) =>
    stepGlyph(pattern, track, from + offset)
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
  narrow = false,
  showRange = false,
}: GridProps) {
  // Narrow cells only get a bar line before each beat.
  const gap = (step: number) =>
    step !== firstStep && step % STEPS_PER_BEAT === 0 ? '│' : narrow ? '' : ' '
  const last = Math.min(pattern.length, firstStep + steps)
  const columns = Array.from(
    { length: last - firstStep },
    (_, index) => firstStep + index
  )
  const labelWidth = LABEL_WIDTH + (narrow ? 1 : 0)
  const paged = pattern.length > steps
  const range = showRange ? ` ${firstStep + 1}–${last}` : ''
  return (
    <Box flexDirection="column">
      <Box>
        {paged ? (
          <Text>
            <PageStrip
              length={pattern.length}
              steps={steps}
              firstStep={firstStep}
              playhead={playhead}
            />
            <Text dimColor>
              {range.padEnd(labelWidth - Math.ceil(pattern.length / steps))}
            </Text>
          </Text>
        ) : (
          <Text>{' '.repeat(labelWidth)}</Text>
        )}
        {columns.map((step) => (
          <Text
            key={step}
            dimColor={step !== playhead}
            bold={step === playhead}
            color={step === playhead ? 'white' : undefined}
          >
            {gap(step)}
            {beatLabel(step, step === playhead, narrow)}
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
            <Text bold={isCursorRow} dimColor={mute}>
              {` ${pad.name.padEnd(8).slice(0, 8)}${mute ? 'M' : ' '}${narrow ? ' ' : ''}`}
            </Text>
            {columns.map((step) => {
              // Past a short row's end, dimmed: the steps it repeats there.
              const past = isPastEnd(pattern, track, step)
              const level = getStep(
                pattern,
                track,
                rowStep(pattern, track, step)
              )
              const isCursor = isCursorRow && cursor?.step === step
              const isPlayhead = isRowPlayhead(pattern, track, step, playhead)
              let cellColor: string | undefined
              if (level > 0) {
                cellColor = level === 3 ? FAMILY_BRIGHT[pad.family] : color
              } else if (isPlayhead) {
                cellColor = 'white'
              }

              return (
                <Text key={step}>
                  <Text dimColor>{gap(step)}</Text>
                  {isCursor ? (
                    <Text
                      bold
                      inverse={noColor}
                      color={level > 0 ? color : 'black'}
                      backgroundColor="whiteBright"
                    >
                      {stepGlyph(pattern, track, step, {
                        narrow,
                        cursor: true,
                      })}
                    </Text>
                  ) : (
                    <Text
                      color={cellColor}
                      dimColor={(level === 0 && !isPlayhead) || mute || past}
                      bold={!past && (level === 3 || isPlayhead)}
                    >
                      {stepGlyph(pattern, track, step, { narrow })}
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
