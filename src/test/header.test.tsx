import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import { createBank } from '../bank.js'
import { DrumMachine } from '../machine.js'
import App, { footerText, MIN_COLUMNS, MIN_ROWS } from '../ui/app.js'
import { fitParts, headerParts, type HeaderPart } from '../ui/header.js'
import { FakeTime, RecordingOutput } from './helpers.js'

const delay = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const makeMachine = () => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock)
  const machine = new DrumMachine({
    output,
    bank: createBank(),
    timers: time.timers,
  })
  return { time, machine }
}

/**
Render the app in a window of this size.
*/
const renderAt = (columns: number, rows: number) => {
  const { time, machine } = makeMachine()
  const app = render(
    <App machine={machine} outputName="pacat" outputKind="stream" />
  )
  Object.defineProperties(app.stdout, {
    columns: { value: columns },
    rows: { value: rows },
  })
  app.stdout.emit('resize')
  return { ...app, machine, time }
}

const headerLine = (frame = '') => frame.split('\n', 1)[0]!.trim()

const texts = (parts: readonly HeaderPart[]) => parts.map((part) => part.text)

const sound = { player: 'pacat' }

test('the header shows only what is unusual', (t) => {
  const { machine } = makeMachine()
  const shown = () => {
    const parts = headerParts(machine.getState(), { sound })
    return texts(fitParts(parts, 200))
  }

  // A working player, a swing of 50% and no tFx: none of them show.
  t.deepEqual(shown(), ['tDrums', '■ stopped', '100 BPM', 'kit Circuit'])
  machine.cycleSwing()
  t.deepEqual(shown(), [
    'tDrums',
    '■ stopped',
    '100 BPM',
    'swing 54%',
    'kit Circuit',
  ])
})

test('sound: off shows plain, and a player that stopped shows as failed', (t) => {
  const { machine } = makeMachine()
  const off = headerParts(machine.getState(), { sound: { off: true } })
  t.true(texts(fitParts(off, 200)).includes('sound: off'))
  t.false(off.some((part) => part.problem === true))
  const failed = headerParts(machine.getState(), {
    sound: { player: 'sox', failed: true },
  })
  t.true(texts(fitParts(failed, 200)).includes('sound: sox failed'))
  t.true(failed.some((part) => part.problem === true))
})

test('sound problems and a failed save are never left out', (t) => {
  const { machine } = makeMachine()
  for (const [state, expected] of [
    [{ player: 'stopped', noPlayer: true }, 'sound: no player'],
    [{ player: 'sox', failed: true }, 'sound: sox failed'],
    [{ player: 'afplay', looseTiming: true }, 'sound: afplay (loose timing)'],
  ] as const) {
    const text: string = expected
    const parts = headerParts(machine.getState(), { sound: state })
    t.true(texts(fitParts(parts, 200)).includes(text), text)
    // The kit goes first; the problem stays, in its short form at the last.
    t.false(texts(fitParts(parts, 40)).includes('kit Circuit'), text)
    t.true(
      fitParts(parts, 30).some((part) => part.problem === true),
      text
    )
  }

  const unsaved = headerParts(machine.getState(), { sound, notSaved: true })
  t.true(texts(fitParts(unsaved, 30)).some((text) => text.includes('saved')))
})

test('the link to tFx shows while linked, and goes first', (t) => {
  const { machine } = makeMachine()
  const parts = headerParts(machine.getState(), {
    sound,
    fx: { type: 'state', strip: 'tdrums', look: 'Dub', delay: 0 },
  })
  t.true(texts(fitParts(parts, 200)).includes('→ tFx Dub'))
  t.deepEqual(texts(fitParts(parts, 46)), [
    'tDrums',
    '■ stopped',
    '100 BPM',
    'kit Circuit',
    '→ tFx',
  ])
  t.false(texts(fitParts(parts, 45)).some((text) => text.includes('tFx')))
})

test('what is on outlasts the kit, and the play state shortens last', (t) => {
  const { machine } = makeMachine()
  machine.addToSong()
  machine.toggleSong()
  machine.toggleMetronome()
  machine.toggleRecord()
  const parts = headerParts(machine.getState(), { sound })
  t.deepEqual(texts(fitParts(parts, 60)), [
    'tDrums',
    '▶ playing',
    '100 BPM',
    '● REC',
    'count-in 4',
    'song',
    'click',
  ])
  // The count-in never goes: the play state drops its word to keep it.
  t.deepEqual(texts(fitParts(parts, 37)), [
    'tDrums',
    '▶',
    '100 BPM',
    '● REC',
    'count-in 4',
  ])
})

for (const [columns, rows] of [
  [100, 30],
  [80, 24],
  [60, 20],
  [MIN_COLUMNS, MIN_ROWS],
] as const) {
  test(`the header at ${columns}x${rows} is never cut off`, async (t) => {
    const { stdin, lastFrame, machine, unmount } = renderAt(columns, rows)
    // A key in a legacy terminal makes releases estimated.
    stdin.write('b')
    await delay(20)
    machine.toggleRecord()
    await delay(20)
    const line = headerLine(lastFrame())
    t.false(line.includes('…'), line)
    t.regex(
      line,
      /^tDrums {2}▶(?: playing)? {2}100 BPM {2}● REC {2}count-in 4/v
    )
    t.true(line.length <= columns - 2, line)
    unmount()
  })
}

test('the list of sets offers ↑↓ and Enter only when it has sets', (t) => {
  t.regex(
    footerText({ keys: 'sets', inner: 98, helpPages: undefined }),
    /↑↓ pick and hear a set {2}Enter load it/v
  )
  const none = footerText({ keys: 'noSets', inner: 98, helpPages: undefined })
  t.true(none.startsWith('Esc cancel'))
  t.false(none.includes('↑↓'))
  t.false(none.includes('Enter'))
  t.is(
    footerText({ keys: 'noSets', inner: 20, helpPages: undefined }),
    'Esc cancel'
  )
})

test('with the help open, the footer says how to turn its pages', (t) => {
  t.is(
    footerText({ keys: 'pads', inner: 78, helpPages: 2 }),
    '↑↓ PgUp PgDn turn pages  ? or Esc closes help'
  )
  t.is(
    footerText({ keys: 'pads', inner: 78, helpPages: 1 }),
    '? or Esc closes help'
  )
})
