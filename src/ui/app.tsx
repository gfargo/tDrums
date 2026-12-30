import { useApp, useInput, useWindowSize } from 'ink'
import { cellWidth } from '@gfargo/tsoundkit/text'
import React, { useEffect, useMemo, useSyncExternalStore } from 'react'
import { actionKeyLabel, type SharedAction } from '@gfargo/tsoundkit/keymap'
import { splitKeys } from '@gfargo/tsoundkit/keys'
import { CannotSuspendError, suspendToShell } from '@gfargo/tsoundkit/terminal'
import {
  Box,
  helpFooterText,
  HelpScreen,
  MessageLine,
  Text,
  useFxState,
} from '@gfargo/tsoundkit/ink'
import type { MidiInput } from '@gfargo/tsoundkit/midi-input'
import type { ShownMessage } from '@gfargo/tsoundkit/messages'
import {
  isTooSmall,
  TooSmallScreen,
  tooSmallAllows,
} from '@gfargo/tsoundkit/too-small'
import { sampleChoices, type SampleWorker } from '../drums/pad-samples.js'
import { PADS, padKeyRows } from '../drums/pads.js'
import type { AudioOutput } from '../audio/output.js'
import type { DrumMachine, MachineState } from '../machine.js'
import {
  getStep,
  isEmpty,
  rowStep,
  STEPS_PER_BEAT,
  type Pattern,
} from '../sequencer/pattern.js'
import { Controls, VIEWS, type ExportResult, type View } from './controls.js'
import Grid, { gridWidth, PageStrip, pageText } from './grid.js'
import Header from './header.js'
import { KEYS } from './keys.js'
import { helpOf } from './help.js'
import Pads from './pads.js'
import SampleSets from './sample-sets.js'
import Sounds, { NUMBERS_WIDTH, SOUNDS_WIDTH } from './sounds.js'
import { ink } from './theme.js'

export type { View } from './controls.js'

/**
What the header needs from the send to tFx: tSoundKit's FxSend.
*/
export type FxStateSource = Parameters<typeof useFxState>[0]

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
const MINIMUM = { columns: MIN_COLUMNS, rows: MIN_ROWS }

export type AppProps = {
  readonly machine: DrumMachine
  readonly outputName: string
  readonly outputKind: 'stream' | 'file' | 'silent'
  /**
  The output, whose `sound` the header shows as it changes. Without it,
  the header goes by `outputName` and `outputKind`.
  */
  readonly output?: Pick<AudioOutput, 'sound'>
  readonly initialView?: View
  /**
  Write the current pattern to WAV and MIDI files; returns a message, at
  once or when the files are written.
  */
  readonly onExport?: () => ExportResult | Promise<ExportResult>
  /**
  The send to tFx, for the header's "→ tFx" while it's linked.
  */
  readonly fx?: FxStateSource
  /**
  The MIDI devices that play the pads, from --midi or the settings file.
  */
  readonly midi?: Pick<MidiInput, 'listen' | 'devices'>
  /**
  Where pads' samples are picked from. Defaults to the working folder.
  */
  readonly sampleFolder?: string
  /**
  Where saved sample sets are listed from. Defaults to tSoundKit's shared
  slices folder.
  */
  readonly slicesFolder?: string
  /**
  Reads samples and sets off the main thread.
  */
  readonly worker?: SampleWorker
}

export default function App({
  machine,
  outputName,
  outputKind,
  output,
  initialView = 'pads',
  onExport,
  fx,
  midi,
  sampleFolder,
  slicesFolder,
  worker,
}: AppProps) {
  const state = useSyncExternalStore(machine.subscribe, machine.getState)
  const { exit, suspendTerminal } = useApp()
  const controls = useMemo(
    () =>
      new Controls({
        machine,
        initialView,
        onExport,
        sampleFolder,
        slicesFolder,
        ...(worker !== undefined && { worker }),
        onQuit() {
          exit()
        },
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
    helpPage,
    mode,
    samples,
    unusable,
    sets,
    midiDevices,
  } = useSyncExternalStore(controls.subscribe, controls.getState)
  const { columns, rows } = useWindowSize()
  const fxState = useFxState(fx)

  useEffect(
    () => () => {
      controls.dispose()
    },
    [controls]
  )

  useEffect(
    () => (midi === undefined ? undefined : controls.listenToMidi(midi)),
    [controls, midi]
  )

  const width = columns > 0 ? columns : 80
  const height = rows > 0 ? rows : 24
  const tooSmall = isTooSmall({ columns, rows }, MINIMUM)
  useInput((input, key) => {
    for (const [character, characterKey] of splitKeys(input, key)) {
      // Only quitting, suspending, Esc and releases act on a screen too
      // small to show what the rest would do.
      if (tooSmall && !tooSmallAllows(character, characterKey, KEYS)) {
        continue
      }

      controls.handleInput(character, characterKey)
    }
  })

  // Inside the padding on each side.
  const inner = width - 2
  const help = {
    width: inner,
    height: height - 3,
    mode,
    syncText: state.sync?.[0],
    midi: midiDevices,
    // Problems still standing, shown or dismissed, can be read again here.
    problems: machine.messages.recall(),
  }
  const helped = helpOf(help)
  const helpPages = helped.pages
  // The keys that turn the help's pages need to know how many there are.
  useEffect(() => {
    controls.setHelpPages(helpPages)
  }, [controls, helpPages])

  if (tooSmall) {
    return (
      <TooSmallScreen
        app="tDrums"
        columns={width}
        rows={height}
        minimum={MINIMUM}
        keys={KEYS}
        keepsGoing={state.playing ? 'The beat keeps playing.' : undefined}
      />
    )
  }

  const { bank } = state
  const pattern = bank.patterns[bank.current]!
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
  // Only a problem with the sound shows in the header.
  const sound = output?.sound ?? {
    player: playerName,
    off: outputKind === 'silent',
    failed: playerName === 'stopped',
    looseTiming: outputKind === 'file',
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
          state={sets}
          width={inner}
          height={height - (compact ? 5 : 9)}
        />
      ) : (
        <Sounds
          settings={bank.pads}
          selected={cursor.track}
          parameter={parameter}
          active={state.active}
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

  const footer = footerText({
    keys: sets ? (sets.sets.length > 0 ? 'sets' : 'noSets') : view,
    inner,
    helpPages: showHelp ? helpPages : undefined,
  })

  return (
    <Box flexDirection="column" paddingX={1} height={height}>
      {/* Only the main area may shrink; a shrunk line would draw over the next. */}
      <Box flexShrink={0}>
        <Header
          state={state}
          sound={sound}
          fx={fxState}
          midi={midiDevices}
          notSaved={state.notSaved}
          width={inner}
        />
      </Box>
      {showHelp ? (
        <Box flexDirection="column" flexGrow={1} overflow="hidden">
          {/* The window may have shrunk since the page was turned. */}
          <HelpScreen {...helped.screen(helpPage)} />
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
        <StatusLine
          message={state.shownMessage}
          sync={showHelp ? undefined : state.sync}
          width={inner}
        />
        <Text dimColor wrap="truncate-end">
          {footer}
        </Text>
      </Box>
    </Box>
  )
}

/**
The latest message (a problem marked "!" in the error colour, or a notice),
or else how sync stands (the help shows that itself).
*/
function StatusLine({
  message,
  sync,
  width,
}: {
  readonly message: ShownMessage | undefined
  readonly sync: readonly string[] | undefined
  readonly width: number
}) {
  if (message !== undefined) {
    return <MessageLine message={message} width={width} />
  }

  return (
    <Text dimColor wrap="truncate-end">
      {sync?.find((text) => cellWidth(text) <= width) ?? sync?.at(-1) ?? ' '}
    </Text>
  )
}

/**
Which keys the bottom line names: a screen's, or the list of sample sets',
with sets in it or none yet.
*/
type FooterKeys = View | 'sets' | 'noSets'

/**
The footers, with the shared keys where the keys setting has put them.
*/
const footers = (): {
  wide: Record<FooterKeys, string>
  narrow: Record<FooterKeys, string>
} => {
  const key = (action: SharedAction) =>
    actionKeyLabel(KEYS, action, { first: true })
  const play = `${key('playStop')} play  ${key('record')} rec`
  const help = `${key('help')} help`
  const close = `${key('silence')} cancel`
  return {
    wide: {
      pads: `QWER ASDF ZXCV pads  ${play}  Tab add hits by step  ${help}`,
      steps: `↑↓←→ move  . add/remove hit  , accent  M mute  Tab screen  ${help}`,
      sounds: `↑↓ pad  ←→ setting  , . change  M mute  ${key('sampleSets')} sets  Tab screen  ${help}`,
      sets: `↑↓ pick and hear a set  Enter load it  ${close}  QWER ASDF ZXCV pads`,
      noSets: `${close}  QWER ASDF ZXCV pads`,
    },
    narrow: {
      pads: `${play}  Tab screen  ${help}`,
      steps: `. add/remove  , accent  Tab  ${help}`,
      sounds: `←→ setting  , . change  ${key('sampleSets')} sets  ${help}`,
      sets: `↑↓ hear  Enter load  ${close}`,
      noSets: close,
    },
  }
}

/**
The line at the bottom: the keys for the screen, or for the list of sample
sets (`sets`, or `noSets` while it has none to pick), or how to turn the
help's pages and close it while it's open (`helpPages` is how many pages it
has). Exported for tests.
*/
export const footerText = ({
  keys,
  inner,
  helpPages,
}: {
  readonly keys: FooterKeys
  readonly inner: number
  readonly helpPages: number | undefined
}): string => {
  if (helpPages !== undefined) {
    return helpFooterText(helpPages, inner, KEYS)
  }

  // The pad keys as they are now, which a padKeys setting can move.
  const { wide: wideFooters, narrow: narrowFooters } = footers()
  const wide = wideFooters[keys].replace('QWER ASDF ZXCV', () => padKeyRows())
  const footer = wide.length <= inner ? wide : narrowFooters[keys]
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
