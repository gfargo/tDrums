import { Box, Text, useInput, useWindowSize } from 'ink'
import React, { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { InputMode } from '../input/key-tracker.js'
import type { DrumMachine } from '../machine.js'
import { isEmpty, STEPS_PER_BEAT } from '../sequencer/pattern.js'
import { Controls, VIEWS, type View } from './controls.js'
import Grid from './grid.js'
import Pads from './pads.js'
import Sounds from './sounds.js'

export type { View } from './controls.js'

const VIEW_LABEL: Record<View, string> = {
  pads: 'Pads',
  steps: 'Steps',
  sounds: 'Sounds',
}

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
}: AppProps) {
  const state = useSyncExternalStore(machine.subscribe, machine.getState)
  const controls = useMemo(
    () => new Controls({ machine, initialView, onExport }),
    // The first view and the export callback only matter at start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [machine]
  )
  const { view, cursor, parameter, showHelp, mode } = useSyncExternalStore(
    controls.subscribe,
    controls.getState
  )
  const { columns, rows } = useWindowSize()

  useEffect(
    () => () => {
      controls.dispose()
    },
    [controls]
  )

  useInput((input, key) => {
    controls.handleInput(input, key)
  })

  const { bank } = state
  const pattern = bank.patterns[bank.current]!
  const stepsPerPage = columns >= 112 ? 32 : 16
  const cursorStep = Math.min(cursor.step, pattern.length - 1)
  const page = Math.floor(
    (view !== 'steps' && state.playing && state.step !== undefined
      ? state.step
      : cursorStep) / stepsPerPage
  )

  const compact = rows > 0 && rows < 30
  const width = columns > 0 ? columns : 80
  const padWidth = Math.max(9, Math.min(16, Math.floor((width - 6) / 4) - 1))
  const playhead =
    state.playing && state.playingPattern === bank.current
      ? state.step
      : undefined

  let soundText = `sound: ${outputName}`
  if (outputKind === 'silent') {
    soundText = 'sound: off (see --help)'
  } else if (outputKind === 'file') {
    soundText = `sound: ${outputName} (loose timing)`
  }

  return (
    <Box flexDirection="column" paddingX={1}>
      <Box gap={2}>
        <Text bold color="redBright">
          tDrums
        </Text>
        <Text color={state.playing ? 'green' : undefined} bold={state.playing}>
          {state.playing ? '▶ playing' : '■ stopped'}
        </Text>
        <Text>
          <Text bold>{bank.tempo}</Text> BPM
        </Text>
        <Text dimColor={bank.swing === 50}>swing {bank.swing}%</Text>
        {state.recording ? (
          <Text bold color="red">
            ● REC
          </Text>
        ) : null}
        {state.metronome ? <Text color="yellow">click</Text> : null}
        {state.noteRepeat ? <Text color="magenta">repeat</Text> : null}
        <Text wrap="truncate-end">kit {state.kitName}</Text>
        <Box flexShrink={1} flexGrow={1}>
          <Text dimColor wrap="truncate-end">
            {soundText}
          </Text>
        </Box>
      </Box>
      <Box gap={1} marginTop={compact ? 0 : 1}>
        <Text dimColor>Pattern</Text>
        {bank.patterns.map((slot, index) => {
          const isCurrent = index === bank.current
          const isPlaying = state.playing && index === state.playingPattern
          return (
            <Text
              key={index}
              inverse={isCurrent}
              bold={isCurrent || isPlaying || !isEmpty(slot)}
              dimColor={!isCurrent && isEmpty(slot)}
              color={isPlaying && !isCurrent ? 'green' : undefined}
            >
              {` ${index + 1} `}
            </Text>
          )
        })}
        <Text dimColor>
          {pattern.length} steps
          {state.queued === undefined
            ? ''
            : `, ${state.playingPattern + 1} plays to the end first`}
        </Text>
      </Box>
      <Box gap={2} marginY={compact ? 0 : 1}>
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
        <Text dimColor>(Tab)</Text>
      </Box>
      {view === 'pads' ? (
        <Box flexDirection="column">
          <Pads
            active={state.active}
            selected={cursor.track}
            settings={bank.pads}
            width={padWidth}
            compact={compact}
          />
          <Box marginTop={1}>
            <Text dimColor>{'Step  '}</Text>
            {Array.from(
              { length: Math.min(pattern.length, stepsPerPage) },
              (_, offset) => {
                const step = page * stepsPerPage + offset
                if (step >= pattern.length) {
                  return null
                }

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
              }
            )}
          </Box>
        </Box>
      ) : null}
      {view === 'steps' ? (
        <Grid
          pattern={pattern}
          cursor={{ track: cursor.track, step: cursorStep }}
          playhead={playhead}
          active={state.active}
          settings={bank.pads}
          firstStep={Math.floor(cursorStep / stepsPerPage) * stepsPerPage}
          steps={stepsPerPage}
        />
      ) : null}
      {view === 'sounds' ? (
        <Sounds
          settings={bank.pads}
          selected={cursor.track}
          parameter={parameter}
          active={state.active}
          kitName={state.kitName}
        />
      ) : null}
      <Box marginTop={1} flexDirection="column">
        {state.message === undefined ? (
          <Text dimColor>Key release: {modeText[mode]}</Text>
        ) : (
          <Text color="yellow">{state.message}</Text>
        )}
        {notice === undefined ? null : <Text color="yellow">{notice}</Text>}
        {showHelp ? <Help /> : <Hints view={view} />}
      </Box>
    </Box>
  )
}

function Hints({ view }: { readonly view: View }) {
  const common = 'Space play · Enter record · 1-8 pattern · -/= tempo · ? help'
  const hint: Record<View, string> = {
    pads: 'Q W E R / A S D F / Z X C V play pads, Shift for accents',
    steps:
      '↑↓←→ move · . step on/off · , accent/ghost · L length · M mute · ⌫ clear row',
    sounds:
      '↑↓ pad · ←→ setting · , . change (Shift for bigger steps) · M mute',
  }
  return (
    <Box flexDirection="column">
      <Text dimColor>{hint[view]}</Text>
      <Text dimColor>{common}</Text>
    </Box>
  )
}

function Help() {
  const lines: Array<[string, string]> = [
    ['Q W E R  A S D F  Z X C V', 'play the pads (hold Shift for an accent)'],
    ['Space / Enter', 'play or stop / record what you play into the pattern'],
    [
      '1-8 / Shift+1-8',
      'switch pattern (at the end of the bar) / copy this pattern there',
    ],
    ['- = (Shift: ±5) / T', 'tempo down, up / tap tempo'],
    ['G / B / N', 'swing / metronome click / note repeat (hold a pad to roll)'],
    ['[ ]', 'previous / next kit'],
    ['Tab', 'switch between Pads, Steps and Sounds'],
    [
      'Arrows . ,',
      'move, switch a step on or off, cycle accent and ghost notes',
    ],
    ['L / Shift+L', 'longer / shorter pattern'],
    ['M / Backspace', 'mute the row / clear the row (whole pattern in Pads)'],
    ['U / Y (or Ctrl+Z / Ctrl+Y)', 'undo / redo'],
    ['O', 'export the pattern as WAV and MIDI'],
    ['Esc / Ctrl+C', 'silence everything / quit (patterns are saved)'],
  ]
  return (
    <Box flexDirection="column">
      {lines.map(([keys, text]) => (
        <Box key={keys}>
          <Box width={28} flexShrink={0}>
            <Text bold>{keys}</Text>
          </Box>
          <Box flexShrink={1}>
            <Text dimColor>{text}</Text>
          </Box>
        </Box>
      ))}
    </Box>
  )
}
