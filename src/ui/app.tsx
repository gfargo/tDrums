import { useApp, useInput, useWindowSize } from 'ink'
import React, {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react'
import type { InputMode } from '@gfargo/tsoundkit/key-tracker'
import { CannotSuspendError, suspendToShell } from '@gfargo/tsoundkit/terminal'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import { sampleChoices } from '../drums/pad-samples.js'
import { PADS } from '../drums/pads.js'
import type { DrumMachine, MachineState } from '../machine.js'
import { isEmpty, STEPS_PER_BEAT, type Pattern } from '../sequencer/pattern.js'
import { Controls, VIEWS, type View } from './controls.js'
import Grid, { gridWidth, PageStrip, pageText } from './grid.js'
import Help from './help.js'
import Pads from './pads.js'
import Sounds, { NUMBERS_WIDTH, SOUNDS_WIDTH } from './sounds.js'

export type { View } from './controls.js'

const VIEW_LABEL: Record<View, string> = {
  pads: 'Pads',
  steps: 'Steps',
  sounds: 'Sounds',
}

/**
The smallest window the layout fits in.
*/
export const MIN_COLUMNS = 44
export const MIN_ROWS = 18

export type AppProps = {
  readonly machine: DrumMachine
  readonly outputName: string
  readonly outputKind: 'stream' | 'file' | 'silent'
  readonly initialView?: View
  /**
  Write the current pattern to WAV and MIDI files; returns a message.
  */
  readonly onExport?: () => string
  readonly notice?: string
  /**
  How long the start-up notice stays, in seconds. Any key clears it sooner.
  */
  readonly noticeSeconds?: number
  /**
  Where pads' samples are picked from. Defaults to the working folder.
  */
  readonly sampleFolder?: string
}

const modeText: Record<InputMode, string> = {
  unknown: 'waiting for the first key',
  native: 'reported by your terminal',
  estimated: "estimated (this terminal doesn't report key releases)",
}

export default function App({
  machine,
  outputName,
  outputKind,
  initialView = 'pads',
  onExport,
  notice,
  noticeSeconds = 10,
  sampleFolder,
}: AppProps) {
  const state = useSyncExternalStore(machine.subscribe, machine.getState)
  const { suspendTerminal } = useApp()
  const controls = useMemo(
    () =>
      new Controls({
        machine,
        initialView,
        onExport,
        sampleFolder,
        onSuspend() {
          suspendToShell(suspendTerminal).catch((error: unknown) => {
            machine.showMessage(
              error instanceof CannotSuspendError
                ? `${error.message}: this terminal has no job control`
                : `Couldn't suspend: ${error instanceof Error ? error.message : String(error)}`
            )
          })
        },
      }),
    // The first view and the export callback only matter at start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [machine]
  )
  const { view, cursor, parameter, showHelp, mode, samples } =
    useSyncExternalStore(controls.subscribe, controls.getState)
  const { columns, rows } = useWindowSize()

  useEffect(
    () => () => {
      controls.dispose()
    },
    [controls]
  )

  // The start-up notice (which player, what went wrong) is for the first
  // moments only: it goes after a while or at the first key.
  const [showNotice, setShowNotice] = useState(notice !== undefined)
  useEffect(() => {
    if (!showNotice) {
      return
    }

    const timer = setTimeout(() => {
      setShowNotice(false)
    }, noticeSeconds * 1000)
    return () => {
      clearTimeout(timer)
    }
  }, [showNotice, noticeSeconds])

  useInput((input, key) => {
    setShowNotice(false)
    controls.handleInput(input, key)
  })

  const width = columns > 0 ? columns : 80
  const height = rows > 0 ? rows : 24
  if (width < MIN_COLUMNS || height < MIN_ROWS) {
    return (
      <Box flexDirection="column">
        <Text bold>tDrums needs a bigger window</Text>
        <Text>
          It's {width}×{height}; make it at least {MIN_COLUMNS}×{MIN_ROWS}.
        </Text>
        <Text dimColor>The beat keeps playing. Ctrl+C quits.</Text>
      </Box>
    )
  }

  const { bank } = state
  const pattern = bank.patterns[bank.current]!
  // Inside the padding on each side.
  const inner = width - 2
  const stepsPerPage = gridWidth(32, false) <= inner ? 32 : 16
  const narrowGrid = gridWidth(stepsPerPage, false) > inner
  const cursorStep = Math.min(cursor.step, pattern.length - 1)
  const compact = height < 30
  const padLayout = padsLayout({
    inner,
    compact,
    length: pattern.length,
    stepsPerPage,
  })
  // The Pads screen pages by what fits in a pad.
  const pageSize = view === 'pads' ? padLayout.steps : stepsPerPage
  const page = Math.floor(focusStep(view, state, cursorStep) / pageSize)
  const firstStep = page * pageSize
  const queuedText = queuedNote(state)
  const stepsText = stepsLabel({
    length: pattern.length,
    firstStep,
    steps: view === 'sounds' ? pattern.length : pageSize,
    room: inner - patternLineWidth(bank.patterns.length) - queuedText.length,
  })
  const rangeInHeader = stepsText.startsWith('steps')

  const playhead =
    state.playing && state.playingPattern === bank.current
      ? state.step
      : undefined

  const playerName = state.outputName ?? outputName
  let soundText = `sound: ${playerName}`
  if (outputKind === 'silent') {
    soundText = 'sound: off (see --help)'
  } else if (outputKind === 'file') {
    soundText = `sound: ${playerName} (loose timing)`
  }

  let main: React.ReactNode
  switch (view) {
    case 'pads': {
      main = (
        <Box flexDirection="column">
          <Pads
            active={state.active}
            selected={cursor.track}
            settings={bank.pads}
            width={padLayout.width}
            compact={compact}
            rows={
              padLayout.rows
                ? { pattern, firstStep, steps: pageSize, playhead }
                : undefined
            }
          />
          <StepLine
            pattern={pattern}
            firstStep={firstStep}
            steps={pageSize}
            playhead={playhead}
            width={inner}
            showRange={!rangeInHeader}
          />
        </Box>
      )
      break
    }

    case 'steps': {
      main = (
        <Grid
          pattern={pattern}
          cursor={{ track: cursor.track, step: cursorStep }}
          playhead={playhead}
          active={state.active}
          settings={bank.pads}
          firstStep={firstStep}
          steps={stepsPerPage}
          narrow={narrowGrid}
          showRange={!rangeInHeader}
        />
      )
      break
    }

    case 'sounds': {
      main = (
        <Sounds
          settings={bank.pads}
          selected={cursor.track}
          parameter={parameter}
          active={state.active}
          kitName={state.kitName}
          missing={state.missingSamples}
          choices={sampleChoices(
            samples,
            bank.pads[PADS[cursor.track]!.id].sample
          )}
          width={inner}
          compact={inner < NUMBERS_WIDTH}
          noSampleColumn={inner < SOUNDS_WIDTH}
          short={height < 19}
        />
      )
      break
    }
  }

  const message = state.message ?? (showNotice ? notice : undefined)
  const quitHint = '  Ctrl+C quit'
  let footer = '? or Esc closes help'
  if (!showHelp) {
    footer = FOOTER[view].length <= inner ? FOOTER[view] : NARROW_FOOTER[view]
  }

  if (!showHelp && footer.length + quitHint.length <= inner) {
    footer += quitHint
  }

  return (
    <Box flexDirection="column" paddingX={1} height={height}>
      {/* Only the main area may shrink; a shrunk line would draw over the next. */}
      <Box flexShrink={0}>
        <Text wrap="truncate-end">
          <Text bold color="redBright">
            tDrums
          </Text>
          <Text>{'  '}</Text>
          <Text
            color={state.playing ? 'green' : undefined}
            bold={state.playing}
          >
            {state.playing ? '▶ playing' : '■ stopped'}
          </Text>
          <Text>
            {'  '}
            <Text bold>{bank.tempo}</Text> BPM
          </Text>
          <RecordMark state={state} />
          {state.metronome ? <Text color="yellow">{'  click'}</Text> : null}
          {state.noteRepeat ? <Text color="magenta">{'  repeat'}</Text> : null}
          {bank.swing === 50 && inner < 70 ? null : (
            <Text dimColor={bank.swing === 50}>
              {'  '}swing {bank.swing}%
            </Text>
          )}
          <Text>
            {'  '}kit {state.kitName}
          </Text>
          {mode === 'estimated' ? (
            <Text dimColor>{'  releases estimated'}</Text>
          ) : null}
          {inner < 76 ? null : (
            <Text dimColor>
              {'  '}
              {soundText}
            </Text>
          )}
        </Text>
      </Box>
      {showHelp ? (
        <Box flexDirection="column" flexGrow={1} overflow="hidden">
          <Help
            width={inner}
            height={height - 3}
            modeText={modeText[mode]}
            syncText={state.sync}
          />
        </Box>
      ) : (
        <>
          <Box marginTop={compact ? 0 : 1} flexShrink={0}>
            <Text wrap="truncate-end">
              <Text dimColor>Pattern </Text>
              {bank.patterns.map((slot, index) => {
                const isCurrent = index === bank.current
                const isPlaying =
                  state.playing && index === state.playingPattern
                return (
                  <Text
                    key={index}
                    inverse={isCurrent}
                    bold={isCurrent || isPlaying || !isEmpty(slot)}
                    dimColor={!isCurrent && isEmpty(slot)}
                    color={isPlaying && !isCurrent ? 'green' : undefined}
                    underline={isPlaying && !isCurrent}
                  >
                    {` ${index + 1} `}
                  </Text>
                )
              })}
              <Text dimColor>
                {' '}
                {stepsText}
                {queuedText}
              </Text>
            </Text>
          </Box>
          <Box gap={2} marginY={compact ? 0 : 1} flexShrink={0}>
            {VIEWS.map((name) => (
              <Text
                key={name}
                bold={name === view}
                underline={name === view}
                dimColor={name !== view}
              >
                {VIEW_LABEL[name]}
              </Text>
            ))}
          </Box>
          <Box flexDirection="column" flexGrow={1} overflow="hidden">
            <Box flexDirection="column" flexShrink={0}>
              {main}
            </Box>
          </Box>
        </>
      )}
      <Box flexDirection="column" flexShrink={0}>
        <MessageLine
          message={message}
          sync={showHelp ? undefined : state.sync}
        />
        <Text dimColor wrap="truncate-end">
          {footer}
        </Text>
      </Box>
    </Box>
  )
}

/**
The latest message, or else how sync stands (help shows that itself).
*/
function MessageLine({
  message,
  sync = ' ',
}: {
  readonly message: string | undefined
  readonly sync: string | undefined
}) {
  if (message !== undefined) {
    return (
      <Text wrap="truncate-end" color="yellow">
        {message}
      </Text>
    )
  }

  return (
    <Text dimColor wrap="truncate-end">
      {sync}
    </Text>
  )
}

const FOOTER: Record<View, string> = {
  pads: 'QWER ASDF ZXCV pads  Space play  Enter rec  Tab view  ? help',
  steps: '↑↓←→ move  . step  , accent  M mute  Tab view  ? help',
  sounds: '↑↓ pad  ←→ setting  , . change  M mute  Tab view  ? help',
}

const NARROW_FOOTER: Record<View, string> = {
  pads: 'Space play  Enter rec  Tab view  ? help',
  steps: '. step  , accent  M mute  Tab  ? help',
  sounds: '←→ setting  , . change  Tab  ? help',
}

/**
How wide the pads are, and whether each shows its row of the pattern. A
row needs one column a step and a space between beats; pads widen for it
when the window has room, and tall windows only (short ones have no line to
spare). With rows shown, the screen pages by what fits: a page of the Steps
screen if possible, otherwise 16 steps. Exported for tests.
*/
export const padsLayout = ({
  inner,
  compact,
  length,
  stepsPerPage,
}: {
  readonly inner: number
  readonly compact: boolean
  readonly length: number
  readonly stepsPerPage: number
}): { width: number; rows: boolean; steps: number } => {
  const width = Math.max(9, Math.min(16, Math.floor((inner - 4) / 4) - 1))
  // Four pads and the gaps between them.
  const widest = Math.max(width, Math.floor((inner - 3) / 4))
  if (!compact) {
    for (const steps of new Set([stepsPerPage, 16])) {
      const shown = Math.min(length, steps)
      // The border and padding, then the steps and beat gaps.
      const needed = 4 + shown + Math.ceil(shown / STEPS_PER_BEAT) - 1
      if (needed <= widest) {
        return { width: Math.max(width, needed), rows: true, steps }
      }
    }
  }

  return { width, rows: false, steps: stepsPerPage }
}

/**
The step whose page is on screen: the cursor's on the Steps screen, the
playhead's elsewhere while playing.
*/
const focusStep = (view: View, state: MachineState, cursorStep: number) =>
  view !== 'steps' && state.playing && state.step !== undefined
    ? state.step
    : cursorStep

/**
After the length on the pattern line, while a switch waits for the loop to
end.
*/
const queuedNote = (state: MachineState) =>
  state.queued === undefined
    ? ''
    : `, ${state.playingPattern + 1} plays to the end first`

// "Pattern ", three columns a slot and a space.
const patternLineWidth = (slots: number) => 'Pattern '.length + slots * 3 + 1

/**
What the pattern line says about steps: which part of a long pattern is on
screen when there's room ("steps 17–32 of 64"), otherwise the length.
*/
export const stepsLabel = ({
  length,
  firstStep,
  steps,
  room,
}: {
  readonly length: number
  readonly firstStep: number
  readonly steps: number
  readonly room: number
}): string => {
  if (length > steps) {
    const text = pageText(firstStep, steps, length)
    if (text.length <= room) {
      return text
    }
  }

  return `${length} steps`
}

export type StepLineProps = {
  readonly pattern: Pattern
  readonly firstStep: number
  readonly steps: number
  readonly playhead: number | undefined
  /**
  Columns the line may use.
  */
  readonly width: number
  /**
  Add the steps shown ("17–32") after the page marks, when the header has
  no room for them.
  */
  readonly showRange: boolean
}

/**
The line under the pads: a mark for each step that has any hit, the
playhead, and the page marks for long patterns.
*/
const StepLine = ({
  pattern,
  firstStep,
  steps,
  playhead,
  width,
  showRange,
}: StepLineProps) => {
  const last = Math.min(pattern.length, firstStep + steps)
  const pageCount = Math.ceil(pattern.length / steps)
  const paged = pageCount > 1
  const range = `${firstStep + 1}–${last}`
  // "Step  " then two columns a step.
  const lineWidth = 6 + (last - firstStep) * 2
  const stripAfter = lineWidth + 2 + pageCount <= width
  const strip = (
    <PageStrip
      length={pattern.length}
      steps={steps}
      firstStep={firstStep}
      playhead={playhead}
    />
  )
  return (
    <Box marginTop={1}>
      {paged && !stripAfter ? (
        // No room after the steps: the marks stand in for the label.
        <Text>
          {strip}
          {' '.repeat(6 - pageCount)}
        </Text>
      ) : (
        <Text dimColor>{'Step  '}</Text>
      )}
      {Array.from({ length: last - firstStep }, (_, offset) => {
        const step = firstStep + offset
        const filled = pattern.tracks.some((row) => row[step]! > 0)
        return (
          <Text key={step}>
            <Text dimColor>
              {step % STEPS_PER_BEAT === 0 && offset > 0 ? '│' : ' '}
            </Text>
            <Text
              color={step === playhead ? 'greenBright' : undefined}
              bold={step === playhead}
              dimColor={step !== playhead && !filled}
            >
              {step === playhead ? '■' : filled ? '▪' : '·'}
            </Text>
          </Text>
        )
      })}
      {paged && stripAfter ? (
        <Text>
          {'  '}
          {strip}
          {showRange && lineWidth + pageCount + range.length + 3 <= width ? (
            <Text dimColor> {range}</Text>
          ) : null}
        </Text>
      ) : null}
    </Box>
  )
}

/**
REC in the header: dim while armed, red with the take's bar while
recording, and the beats left while counting in.
*/
const RecordMark = ({ state }: { readonly state: MachineState }) => {
  if (!state.recording) {
    return null
  }

  if (state.countingIn !== undefined) {
    return (
      <Text>
        <Text dimColor>{'  ● REC'}</Text>
        <Text bold color="yellow">
          {'  count-in '}
          {state.countingIn}
        </Text>
      </Text>
    )
  }

  if (!state.playing) {
    return <Text dimColor>{'  ● REC'}</Text>
  }

  return (
    <Text bold color="red">
      {'  ● REC'}
      {state.takeBar === undefined ? '' : ` bar ${state.takeBar}`}
    </Text>
  )
}
