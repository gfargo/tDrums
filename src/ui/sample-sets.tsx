import React from 'react'
import { Box, Text, wrapText } from '@gfargo/tsoundkit/ink'
import {
  NO_SETS_TEXT,
  padRange,
  type SliceSetEntry,
} from '../drums/slice-sets.js'
import { shortName } from './sounds.js'

const NAME_WIDTH = 24

/**
One line for each set, fitted to `width` columns: its name, how many
slices, whether it's hits or an instrument, and which pads it fills when
there's room for every set's. Exported for tests.
*/
export const setLines = (
  sets: readonly SliceSetEntry[],
  width: number
): string[] => {
  const slices = (set: SliceSetEntry) =>
    `${set.slices} slice${set.slices === 1 ? '' : 's'}`
  const slicesWidth = Math.max(0, ...sets.map((set) => slices(set).length))
  const kindWidth = Math.max(0, ...sets.map((set) => set.kind.length))
  // The mark before each name, and two spaces between columns.
  const room = width - 2
  const longest = Math.max(...sets.map((set) => set.name.length))
  const name = Math.max(
    8,
    Math.min(NAME_WIDTH, longest, room - slicesWidth - 2)
  )
  const showKind = name + slicesWidth + kindWidth + 4 <= room
  const padsWidth = Math.max(
    0,
    ...sets.map((set) => padRange(set.slices).length)
  )
  // All the sets' pads or none, so the column never stops part way down.
  const showPads =
    showKind && name + slicesWidth + kindWidth + padsWidth + 6 <= room
  return sets.map((set) => {
    let line = `${shortName(set.name, name).padEnd(name)}  ${slices(set).padEnd(slicesWidth)}`
    if (showKind) {
      line += `  ${set.kind.padEnd(kindWidth)}`
      if (showPads) {
        line += `  ${padRange(set.slices)}`
      }
    }

    return line.trimEnd()
  })
}

/**
The line under the list, as much of it as fits in `width` columns.
Exported for tests.
*/
export const setsNote = (width: number): string =>
  [
    'Slice 1 goes on the kick, 2 on the snare and so on; U undoes it.',
    'Slice 1 goes on the kick and so on; U undoes it.',
    'Slice 1 goes on the kick; U undoes it.',
  ].find((note) => note.length <= width) ?? 'U undoes it.'

/**
Which sets fit in `rows` lines, keeping the picked one in sight. Exported
for tests.
*/
export const setWindow = (
  count: number,
  selected: number,
  rows: number
): { start: number; end: number } => {
  const shown = Math.max(1, rows)
  if (count <= shown) {
    return { start: 0, end: count }
  }

  const start = Math.max(
    0,
    Math.min(selected - Math.floor(shown / 2), count - shown)
  )
  return { start, end: start + shown }
}

export type SampleSetsProps = {
  readonly sets: readonly SliceSetEntry[]
  readonly selected: number
  /**
  Columns and lines the list may use.
  */
  readonly width: number
  readonly height: number
}

/**
The list of saved sample sets to load onto the pads, in place of the
Sounds table while it's open.
*/
export default function SampleSets({
  sets,
  selected,
  width,
  height,
}: SampleSetsProps) {
  if (sets.length === 0) {
    return (
      <Box flexDirection="column">
        <Text bold>Load a sample set onto the pads</Text>
        {wrapText(NO_SETS_TEXT, width).map((line) => (
          <Text key={line}>{line}</Text>
        ))}
        <Text dimColor wrap="truncate-end">
          Esc goes back to the sounds.
        </Text>
      </Box>
    )
  }

  // The title and the line under the list.
  const { start, end } = setWindow(sets.length, selected, height - 2)
  const lines = setLines(sets, width)
  const place =
    end - start < sets.length ? `  ${selected + 1} of ${sets.length}` : ''
  return (
    <Box flexDirection="column">
      <Text wrap="truncate-end">
        <Text bold>Load a sample set onto the pads</Text>
        <Text dimColor>{place}</Text>
      </Text>
      {sets.slice(start, end).map((set, offset) => {
        const index = start + offset
        const isSelected = index === selected
        return (
          <Text
            key={set.folder}
            wrap="truncate-end"
            bold={isSelected}
            inverse={isSelected}
            dimColor={!isSelected && set.kind !== 'hits'}
          >
            {`${isSelected ? '›' : ' '} ${lines[index]!}`}
          </Text>
        )
      })}
      <Text dimColor wrap="truncate-end">
        {setsNote(width)}
      </Text>
    </Box>
  )
}
