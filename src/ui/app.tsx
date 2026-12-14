import { useApp, useInput, useWindowSize } from 'ink'
import React, {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react'
import { splitKeys } from '@gfargo/tsoundkit/keys'
import { CannotSuspendError, suspendToShell } from '@gfargo/tsoundkit/terminal'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import { sampleChoices } from '../drums/pad-samples.js'
import { PADS, padKeyRows } from '../drums/pads.js'
import type { DrumMachine, MachineState } from '../machine.js'
import {
  getStep,
  isEmpty,
  rowStep,
  STEPS_PER_BEAT,
  type Pattern,
} from '../sequencer/pattern.js'
import { Controls, VIEWS, type View } from './controls.js'
import Grid, { gridWidth, PageStrip, pageText } from './grid.js'
import Help, { helpLayout } from './help.js'
import Pads from './pads.js'
import SampleSets from './sample-sets.js'
import Sounds, { NUMBERS_WIDTH, SOUNDS_WIDTH } from './sounds.js'
import { ink } from './theme.js'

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
  Write the current pattern to WAV and MIDI files; returns a message, at
  once or when the files are written.
  */
  readonly onExport?: () => string | Promise<string>
  readonly notice?: string
  /**
  How long the start-up notice stays, in seconds. Any key clears it sooner.
  */
  readonly noticeSeconds?: number
  /**
  Where pads' samples are picked from. Defaults to the working folder.
  */
  readonly sampleFolder?: string
  /**
  Where saved sample sets are listed from. Defaults to tSoundKit's shared
  slices folder.
  */
  readonly slicesFolder?: string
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
  slicesFolder,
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
        slicesFolder,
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
  const {
    view,
    cursor,
    parameter,
    showHelp,
    mode,
    samples,
    unusable,
    sets,
    setIndex,
  } = useSyncExternalStore(controls.subscribe, controls.getState)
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
    for (const [character, characterKey] of splitKeys(input, key)) {
      controls.handleInput(character, characterKey)
    }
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
      main = sets ? (
        <SampleSets
          sets={sets}
          selected={setIndex}
          width={inner}
          height={height - (compact ? 5 : 9)}
        />
      ) : (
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
          unusable={unusable}
          width={inner}
          compact={inner < NUMBERS_WIDTH}
          noSampleColumn={inner < SOUNDS_WIDTH}
          short={height < 19}
        />
      )
      break
    }
  }

  const song = songStrip(state, compact ? inner - VIEWS_WIDTH - 3 : inner)

  const message = state.message ?? (showNotice ? notice : undefined)
  const help = {
    width: inner,
    height: height - 3,
    mode,
    syncText: state.sync,
  }
  const footer = footerText({
    keys: sets ? 'sets' : view,
    inner,
    helpPages: showHelp ? helpLayout(help).pages.length : undefined,
  })

  return (
    <Box flexDirection="column" paddingX={1} height={height}>
      {/* Only the main area may shrink; a shrunk line would draw over the next. */}
      <Box flexShrink={0}>
        <Text wrap="truncate-end">
          <Text bold color={ink('redBright')}>
            tDrums
          </Text>
          <Text>{'  '}</Text>
          <Text
            color={state.playing ? ink('green') : undefined}
            bold={state.playing}
          >
            {state.playing ? '▶ playing' : '■ stopped'}
          </Text>
          <Text>
            {'  '}
            <Text bold>{bank.tempo}</Text> BPM
          </Text>
          <RecordMark state={state} />
          {state.songMode ? (
            <Text bold color={ink('cyan')}>
              {'  song'}
            </Text>
          ) : null}
          {state.metronome ? (
            <Text color={ink('yellow')}>{'  click'}</Text>
          ) : null}
          {state.noteRepeat ? (
            <Text color={ink('magenta')}>{'  repeat'}</Text>
          ) : null}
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
          <Help {...help} />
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
                    color={isPlaying && !isCurrent ? ink('green') : undefined}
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
          <ViewsLine view={view} song={song} compact={compact} />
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
      <Text wrap="truncate-end" color={ink('yellow')}>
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

const FOOTER: Record<View | 'sets', string> = {
  pads: 'QWER ASDF ZXCV pads  Space play  Enter rec  Tab view  ? help',
  steps: '↑↓←→ move  . step  , accent  M mute  Tab view  ? help',
  sounds: '↑↓ pad  ←→ setting  , . change  M mute  ` sets  Tab view  ? help',
  sets: '↑↓ pick a set  Enter load it  Esc cancel  QWER ASDF ZXCV pads',
}

const NARROW_FOOTER: Record<View | 'sets', string> = {
  pads: 'Space play  Enter rec  Tab view  ? help',
  steps: '. step  , accent  M mute  Tab  ? help',
  sounds: '←→ setting  , . change  ` sets  ? help',
  sets: '↑↓ pick  Enter load  Esc cancel',
}

/**
The line at the bottom: the keys for the screen, or for the list of sample
sets (`sets`), or how to close the help while it's open (`helpPages` is
how many pages it has).
*/
const footerText = ({
  keys,
  inner,
  helpPages,
}: {
  readonly keys: View | 'sets'
  readonly inner: number
  readonly helpPages: number | undefined
}): string => {
  if (helpPages !== undefined) {
    return helpPages > 1
      ? 'PgUp PgDn pages  ? or Esc closes help'
      : '? or Esc closes help'
  }

  // The pad keys as they are now, which a padKeys setting can move.
  const wide = FOOTER[keys].replace('QWER ASDF ZXCV', () => padKeyRows())
  const footer = wide.length <= inner ? wide : NARROW_FOOTER[keys]
  const quitHint = '  Ctrl+C quit'
  return footer.length + quitHint.length <= inner ? footer + quitHint : footer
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
        const filled = pattern.tracks.some(
          (_row, track) =>
            getStep(pattern, track, rowStep(pattern, track, step)) > 0
        )
        return (
          <Text key={step}>
            <Text dimColor>
              {step % STEPS_PER_BEAT === 0 && offset > 0 ? '│' : ' '}
            </Text>
            <Text
              color={step === playhead ? ink('greenBright') : undefined}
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

// The screen names and the gaps between them.
const VIEWS_WIDTH =
  VIEWS.reduce((sum, name) => sum + VIEW_LABEL[name].length, 0) +
  (VIEWS.length - 1) * 2

/**
The song's strip, when there is a song or song mode is on.
*/
const songStrip = (state: MachineState, width: number) =>
  state.bank.song.length > 0 || state.songMode ? (
    <SongStrip
      song={state.bank.song}
      songMode={state.songMode}
      position={state.playing ? state.songPosition : undefined}
      width={width}
    />
  ) : undefined

/**
The screen names, with the song's strip above them, in the gap under the
pattern line, or beside them when there's no gap.
*/
function ViewsLine({
  view,
  song,
  compact,
}: {
  readonly view: View
  readonly song: React.ReactNode | undefined
  readonly compact: boolean
}) {
  const above = song !== undefined && !compact
  const beside = song !== undefined && compact
  return (
    <>
      {above ? <Box flexShrink={0}>{song}</Box> : null}
      <Box
        gap={2}
        marginTop={compact || above ? 0 : 1}
        marginBottom={compact ? 0 : 1}
        flexShrink={0}
      >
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
        {beside ? <Box marginLeft={1}>{song}</Box> : null}
      </Box>
    </>
  )
}

/**
Which of a song's patterns fit in `room` slots, keeping `position` (the one
playing) in sight. Exported for tests.
*/
export const songWindow = (
  length: number,
  position: number | undefined,
  room: number
): { start: number; end: number } => {
  if (length <= room) {
    return { start: 0, end: length }
  }

  const shown = Math.max(1, room)
  const start = Math.max(
    0,
    Math.min((position ?? 0) - Math.floor(shown / 2), length - shown)
  )
  return { start, end: start + shown }
}

/**
The song under the pattern line: its patterns in order, the one playing
marked while the song plays, and how to play it while song mode is off.
*/
export function SongStrip({
  song,
  songMode,
  position,
  width,
}: {
  readonly song: readonly number[]
  readonly songMode: boolean
  /**
  Where in the song the pattern being heard is, while it plays.
  */
  readonly position: number | undefined
  readonly width: number
}) {
  const label = 'Song '
  const hint = songMode ? '' : '  K plays it'
  const showHint = hint.length > 0 && width >= label.length + 8 + hint.length
  // Two columns a pattern, and room for "… " at each end.
  let room = Math.floor(
    (width - label.length - (showHint ? hint.length : 0)) / 2
  )
  if (song.length > room) {
    room -= 2
  }

  const playing =
    position === undefined || song.length === 0
      ? undefined
      : Math.min(position, song.length - 1)
  const { start, end } = songWindow(song.length, playing, room)
  return (
    <Text wrap="truncate-end">
      <Text
        bold={songMode}
        color={songMode ? ink('cyan') : undefined}
        dimColor={!songMode}
      >
        {label}
      </Text>
      {song.length === 0 ? <Text dimColor>empty</Text> : null}
      {start > 0 ? <Text dimColor>… </Text> : null}
      {song.slice(start, end).map((slot, offset) => {
        const index = start + offset
        const isPlaying = index === playing
        return (
          <Text key={index}>
            {offset > 0 ? ' ' : ''}
            <Text
              bold={isPlaying}
              color={isPlaying ? ink('green') : undefined}
              inverse={isPlaying}
            >
              {slot + 1}
            </Text>
          </Text>
        )
      })}
      {end < song.length ? <Text dimColor> …</Text> : null}
      {showHint ? <Text dimColor>{hint}</Text> : null}
    </Text>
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
        <Text bold color={ink('yellow')}>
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
    <Text bold color={ink('red')}>
      {'  ● REC'}
      {state.takeBar === undefined ? '' : ` bar ${state.takeBar}`}
    </Text>
  )
}
