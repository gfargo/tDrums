import React from 'react'
import type {
  SampleSetInfo,
  SetPickerState,
} from '@gfargo/tsoundkit/sample-sets'
import { SetPicker } from '@gfargo/tsoundkit/set-picker'
import { padRange } from '../drums/slice-sets.js'
import { ink } from './theme.js'

/**
The line under the list, as much of it as fits in `width` columns: where
the marked set's slices go, which pads that fills, and that U undoes it.
Exported for tests.
*/
export const setsNote = (
  set: Pick<SampleSetInfo, 'slices'> | undefined,
  width: number
): string => {
  const slices = set?.slices ?? 0
  const pads = padRange(slices)
  let notes: string[]
  if (slices === 0) {
    notes = [
      'Slice 1 goes on the kick, 2 on the snare and so on; U undoes it.',
      'Slice 1 goes on the kick and so on; U undoes it.',
      'Slice 1 goes on the kick; U undoes it.',
    ]
  } else if (slices === 1) {
    notes = [
      'Its one slice goes on the kick; U undoes it.',
      'Slice 1 goes on the kick; U undoes it.',
    ]
  } else {
    notes = [
      `Slice 1 goes on the kick, 2 on the snare and so on (${pads}); U undoes it.`,
      `Slice 1 goes on the kick and so on (${pads}); U undoes it.`,
      `Fills ${pads}; U undoes it.`,
      'Slice 1 goes on the kick; U undoes it.',
    ]
  }

  return notes.find((note) => note.length <= width) ?? 'U undoes it.'
}

export type SampleSetsProps = {
  readonly state: SetPickerState
  /**
  Columns and lines the picker may use.
  */
  readonly width: number
  readonly height: number
}

/**
The sample set picker from tSoundKit, set up to load a set onto the pads,
in place of the Sounds table while it's open.
*/
export default function SampleSets({ state, width, height }: SampleSetsProps) {
  return (
    <SetPicker
      state={state}
      title="Load a sample set onto the pads"
      note={setsNote(state.sets[state.index], width)}
      width={width}
      height={height}
      color={ink('redBright')}
    />
  )
}
