import { useInput, useWindowSize, type Key } from 'ink'
import React, { useEffect, useSyncExternalStore } from 'react'
import { normalizeKey, splitKeys } from '@gfargo/tsoundkit/keys'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import {
  describeResult,
  LEAD_IN_CLICKS,
  MIN_CALIBRATION_TAPS,
  type Calibration,
} from '../calibrate.js'
import { trackForKey } from '../drums/pads.js'
import { ink } from './theme.js'

export type CalibrateProps = {
  /**
  Saves what it measures (see its `save` option).
  */
  readonly calibration: Calibration
  /**
  Go on to the drum machine, with the latency measured, if any.
  */
  readonly onDone: (latency: number | undefined) => void
  readonly onQuit: () => void
}

/**
The latency check before the main screen (`--calibrate`): clicks play, the
player taps along, and the gap between them becomes the latency setting.
*/
export default function Calibrate({
  calibration,
  onDone,
  onQuit,
}: CalibrateProps) {
  const state = useSyncExternalStore(
    calibration.subscribe,
    calibration.getState
  )
  const { columns } = useWindowSize()

  useEffect(() => {
    calibration.start()
    return () => {
      calibration.stop()
    }
  }, [calibration])

  const { result, saved = '' } = state

  const handleKey = (input: string, key: Key) => {
    const press = normalizeKey(input, key)
    if (press.type === 'release' || press.type === 'repeat') {
      return
    }

    if (press.ctrl && press.char === 'c') {
      onQuit()
      return
    }

    if (state.phase === 'done') {
      if (press.char === 'r') {
        calibration.start()
      } else if (press.name === 'return' || press.name === 'escape') {
        onDone(result?.ok === true ? result.latency : undefined)
      }

      return
    }

    if (press.name === 'escape') {
      calibration.stop()
      onDone(undefined)
    } else if (
      press.name === 'space' ||
      (press.name === undefined && trackForKey(press.char) !== undefined)
    ) {
      calibration.tap()
    }
  }

  useInput((input, key) => {
    // Two taps that reach the app in one read still count as two.
    for (const [character, characterKey] of splitKeys(input, key)) {
      handleKey(character, characterKey)
    }
  })

  const width = columns > 0 ? columns - 2 : 78
  const beats = Array.from({ length: calibration.total }, (_, index) => {
    const heard = index < state.clicks
    if (index < LEAD_IN_CLICKS) {
      return heard ? '○' : '·'
    }

    return heard ? '●' : '·'
  })
  const dots = beats.join(width >= calibration.total * 2 ? ' ' : '')

  let status: React.ReactNode
  switch (state.phase) {
    case 'ready':
    case 'listen': {
      status = <Text>Listen to the first {LEAD_IN_CLICKS} clicks…</Text>
      break
    }

    case 'tap': {
      status = (
        <Text>
          <Text bold color={ink('redBright')}>
            Tap along
          </Text>
          <Text dimColor>
            {'  '}
            {state.taps} {state.taps === 1 ? 'tap' : 'taps'}
          </Text>
        </Text>
      )
      break
    }

    case 'done': {
      status = (
        <Box flexDirection="column">
          <Text
            bold
            color={result?.ok ? ink('greenBright') : ink('yellowBright')}
          >
            {result === undefined ? '' : describeResult(result)}
          </Text>
          <Text dimColor>{result?.ok ? saved : 'Nothing was saved.'}</Text>
        </Box>
      )
      break
    }
  }

  const footer =
    state.phase === 'done'
      ? result?.ok
        ? 'Enter starts tDrums  R tries again'
        : 'R tries again  Enter starts tDrums without it'
      : 'Esc skips  Ctrl+C quits'

  return (
    <Box flexDirection="column" paddingX={1}>
      <Text bold>tDrums latency check</Text>
      <Text> </Text>
      <Text wrap="wrap">
        Tap Space (or any pad key) on each click you hear. It takes about ten
        seconds; tap at least {MIN_CALIBRATION_TAPS} times.
      </Text>
      <Text> </Text>
      <Text wrap="truncate-end">{dots}</Text>
      <Text> </Text>
      {status}
      <Text> </Text>
      <Text dimColor wrap="truncate-end">
        {footer}
      </Text>
    </Box>
  )
}
