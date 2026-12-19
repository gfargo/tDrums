import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import type { KeyPress } from '@gfargo/tsoundkit/keys'
import { createBank } from '../bank.js'
import { PADS } from '../drums/pads.js'
import { DrumMachine } from '../machine.js'
import { getStep, isEmpty } from '../sequencer/pattern.js'
import App, { MIN_COLUMNS, MIN_ROWS, padsLayout } from '../ui/app.js'
import Grid, { beatLabel, gridWidth, pageMarks, pageText } from '../ui/grid.js'
import Pads, { padLabel, padRowText } from '../ui/pads.js'
import { NUMBERS_WIDTH, parameterText, SOUNDS_WIDTH } from '../ui/sounds.js'
import { Controls } from '../ui/controls.js'
import Help, { helpSections } from '../ui/help.js'
import { FakeTime, RecordingOutput } from './helpers.js'

const KICK = PADS.findIndex((pad) => pad.id === 'kick')
const SNARE = PADS.findIndex((pad) => pad.id === 'snare')

const delay = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/**
Wait until `check` holds, or two seconds have gone: a busy test run can be
slow to draw.
*/
const until = async (check: () => boolean | undefined): Promise<boolean> => {
  for (let waited = 0; waited < 2000; waited += 20) {
    if (check()) {
      return true
    }

    // eslint-disable-next-line no-await-in-loop -- polling
    await delay(20)
  }

  return check() ?? false
}

const makeMachine = () => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock)
  const machine = new DrumMachine({
    output,
    bank: createBank(),
    timers: time.timers,
  })
  return { time, output, machine }
}

const renderApp = (onExport?: () => string) => {
  const { output, machine, time } = makeMachine()
  const app = render(
    <App
      machine={machine}
      outputName="test"
      outputKind="silent"
      onExport={onExport}
    />
  )
  return { ...app, output, machine, time }
}

const press = (char: string, change: Partial<KeyPress> = {}): KeyPress => ({
  char,
  name: undefined,
  shift: false,
  ctrl: false,
  meta: false,
  type: undefined,
  ...change,
})

const named = (name: KeyPress['name'], change: Partial<KeyPress> = {}) =>
  press('', { name, ...change })

test('renders the pads, header and hints', (t) => {
  const { lastFrame, unmount } = renderApp()
  const frame = lastFrame() ?? ''
  t.true(frame.includes('tDrums'))
  t.true(frame.includes('100 BPM'))
  t.true(frame.includes('kit Circuit'))
  t.true(frame.includes('Kick'))
  t.true(frame.includes('Cowbell'))
  t.true(frame.includes('? help'))
  t.false(frame.includes('releases estimated'))
  unmount()
})

test('pads play on key press and report releases in kitty terminals', async (t) => {
  const { stdin, lastFrame, output, unmount } = renderApp()
  await delay(20)
  stdin.write('\u{1B}[122u') // Z down
  await delay(20)
  t.deepEqual(output.ids(), ['kick'])
  t.false(lastFrame()?.includes('releases estimated'))
  stdin.write('\u{1B}[122;1:2u') // Z repeat
  stdin.write('\u{1B}[122;1:3u') // Z up
  await delay(20)
  t.deepEqual(output.ids(), ['kick'])
  stdin.write('\u{1B}[120;2u') // Shift+X: accented snare
  await delay(20)
  t.is(output.ids()[1], 'snare')
  t.true(output.played[1]!.options.gain! > output.played[0]!.options.gain!)
  unmount()
})

test('pads hit together in one read all play', async (t) => {
  const { stdin, output, lastFrame, unmount } = renderApp()
  await delay(20)
  stdin.write('zc') // Kick and closed hat, in a terminal without key events
  await delay(20)
  t.deepEqual(output.ids(), ['kick', 'closedHat'])
  stdin.write('ll') // Two presses of L in one read: 16 to 24 to 32 steps
  await delay(20)
  t.true(lastFrame()?.includes('of 32'))
  unmount()
})

test('a pad and Enter or Space in one read both act', async (t) => {
  const first = renderApp()
  await delay(20)
  // Without key events, a pad and Enter typed together arrive as "q\r".
  first.stdin.write('q\r')
  await delay(20)
  t.is(first.output.ids()[0], 'rim')
  t.true(first.machine.getState().recording)
  first.unmount()
  const second = renderApp()
  await delay(20)
  second.stdin.write('z ')
  await delay(20)
  t.is(second.output.ids()[0], 'kick')
  t.true(second.machine.getState().playing)
  second.unmount()
})

test('legacy terminals still play pads', async (t) => {
  const { stdin, lastFrame, output, unmount } = renderApp()
  await delay(20)
  stdin.write('x')
  await delay(20)
  t.deepEqual(output.ids(), ['snare'])
  // Said once, as a notice, not kept in the header.
  t.true(lastFrame()?.includes('Key releases are estimated here'))
  t.false(lastFrame()?.split('\n', 1)[0]!.includes('estimated'))
  unmount()
})

test('Tab switches screens and help opens with ?', async (t) => {
  const { stdin, lastFrame, unmount } = renderApp()
  await delay(20)
  stdin.write('\t')
  await delay(20)
  t.true(lastFrame()?.includes('. step  , accent'))
  stdin.write('\t')
  await delay(20)
  t.true(lastFrame()?.includes('decay'))
  stdin.write('?')
  await delay(20)
  t.true(lastFrame()?.includes('redo what Backspace undid'))
  stdin.write('\u{1B}')
  await delay(60)
  t.false(lastFrame()?.includes('redo what Backspace undid'))
  unmount()
})

const helpRowsShown = (frame: string) => {
  const lines = frame.split('\n')
  // Long keys wrap within their column: the line has at least their start.
  return helpSections()
    .flatMap(([, keys]) => keys)
    .filter(([key, what]) =>
      lines.some(
        (line) =>
          (line.includes(`${key}  `) ||
            line.includes(`${key.split(' ', 1)[0]!} `)) &&
          line.includes(what)
      )
    )
}

test('every help label fits in full at 80 columns', (t) => {
  // An 80-column window leaves the help 78, in two columns.
  const { lastFrame, unmount } = render(
    <Help width={78} height={60} mode="estimated" />
  )
  const frame = lastFrame() ?? ''
  t.is(helpRowsShown(frame).length, helpSections().flatMap(([, k]) => k).length)
  t.false(frame.includes('…'))
  t.false(frame.includes('more below'))
  t.true(frame.includes('Key releases: estimated in this terminal'))
  unmount()
})

/**
Make the test terminal this size.
*/
const resize = (
  stdout: NodeJS.EventEmitter,
  columns: number,
  rows: number
): void => {
  Object.defineProperties(stdout, {
    columns: { value: columns, configurable: true },
    rows: { value: rows, configurable: true },
  })
  stdout.emit('resize')
}

const pageDown = '\u{1B}[6~'
const pageUp = '\u{1B}[5~'

/**
The help's page line, "2/3", as a page and a count; one page has none.
*/
const helpPageOf = (frame: string): { page: number; pages: number } => {
  const match = frame
    .split('\n')
    .map((line) => /^ *(?<page>\d+)\/(?<pages>\d+) *$/v.exec(line))
    .find((each) => each !== null)
  return match
    ? {
        page: Number(match.groups!['page']),
        pages: Number(match.groups!['pages']),
      }
    : { page: 1, pages: 1 }
}

for (const [columns, rows] of [
  [100, 30],
  [80, 24],
  [60, 20],
  [MIN_COLUMNS, MIN_ROWS],
] as const) {
  test(`every key in the help can be reached at ${columns}x${rows}`, async (t) => {
    const { stdin, stdout, lastFrame, unmount } = renderApp()
    resize(stdout, columns, rows)
    await delay(20)
    stdin.write('?')
    await delay(20)
    const shown = new Set<string>()
    let frame = lastFrame() ?? ''
    const { pages } = helpPageOf(frame)
    for (let page = 1; ; page++) {
      t.true(frame.split('\n').length <= rows, `page ${page} fits`)
      for (const [key] of helpRowsShown(frame)) {
        shown.add(key)
      }

      if (page === pages) {
        break
      }

      t.true(
        frame.includes(
          columns - 2 < 45
            ? '↑↓ turn pages  ? or Esc closes help'
            : '↑↓ PgUp PgDn turn pages  ? or Esc closes help'
        )
      )
      const before = frame
      stdin.write(pageDown)
      // eslint-disable-next-line no-await-in-loop -- one page at a time
      await delay(20)
      frame = lastFrame() ?? ''
      t.not(frame, before)
      t.is(helpPageOf(frame).page, page + 1)
    }

    t.is(shown.size, helpSections().flatMap(([, keys]) => keys).length)
    // The key-release note is on the last page.
    t.true(frame.includes('Key releases:'))
    if (pages === 1) {
      t.false(frame.includes('PgUp PgDn'))
    } else {
      // Past the last page it stays there; Page Up goes back.
      stdin.write(pageDown)
      await delay(20)
      t.is(helpPageOf(lastFrame() ?? '').page, pages)
      stdin.write(pageUp)
      await delay(20)
      t.is(helpPageOf(lastFrame() ?? '').page, pages - 1)
    }

    unmount()
  })
}

test('the arrows turn the help pages, and keys behind the help do nothing', async (t) => {
  const { stdin, stdout, lastFrame, machine, output, unmount } = renderApp()
  resize(stdout, 60, 20)
  await delay(20)
  stdin.write('\t')
  await delay(20)
  stdin.write('?')
  await delay(20)
  t.is(helpPageOf(lastFrame() ?? '').page, 1)
  stdin.write('\u{1B}[B')
  await delay(20)
  t.is(helpPageOf(lastFrame() ?? '').page, 2)
  stdin.write('\u{1B}[A')
  await delay(20)
  t.is(helpPageOf(lastFrame() ?? '').page, 1)
  // A step key, a pad and Space don't act behind the help.
  const before = machine.currentPattern
  stdin.write('.')
  stdin.write('z')
  stdin.write(' ')
  await delay(20)
  t.is(machine.currentPattern, before)
  t.deepEqual(output.ids(), [])
  t.false(machine.getState().playing)
  // Esc closes it, and the keys act again.
  stdin.write('\u{1B}')
  await delay(60)
  t.false(lastFrame()?.includes('closes help'))
  stdin.write('.')
  await delay(20)
  t.not(machine.currentPattern, before)
  unmount()
})

test('a one-page help leaves the arrows alone', async (t) => {
  const { stdin, stdout, lastFrame, unmount } = renderApp()
  resize(stdout, 160, 60)
  await delay(20)
  stdin.write('?')
  await delay(20)
  t.is(helpPageOf(lastFrame() ?? '').pages, 1)
  t.true(lastFrame()?.includes('? or Esc closes help'))
  t.false(lastFrame()?.includes('PgUp'))
  unmount()
})

test('keys arriving together each see the one before', (t) => {
  const { machine } = makeMachine()
  const controls = new Controls({ machine, initialView: 'steps' })
  const before = getStep(machine.currentPattern, KICK, 2)
  controls.handle(named('right'))
  controls.handle(named('right'))
  controls.handle(press('.'))
  controls.handle(named('down'))
  controls.handle(press(','))
  t.not(getStep(machine.currentPattern, KICK, 2), before)
  t.is(getStep(machine.currentPattern, SNARE, 2), 2)
  t.deepEqual(controls.getState().cursor, { track: SNARE, step: 2 })
})

test('arrows in the pads screen move to the steps screen', (t) => {
  const { machine } = makeMachine()
  const controls = new Controls({ machine })
  controls.handle(named('right'))
  t.is(controls.getState().view, 'steps')
  t.is(controls.getState().cursor.step, 1)
  controls.handle(named('left', { shift: true }))
  t.is(controls.getState().cursor.step, 13)
})

test('the sounds screen changes the chosen setting', (t) => {
  const { machine } = makeMachine()
  const controls = new Controls({ machine, initialView: 'sounds' })
  controls.handle(named('right'))
  controls.handle(named('right'))
  t.is(controls.getState().parameter, 'tune')
  controls.handle(press('.'))
  controls.handle(press('.', { shift: true }))
  t.is(machine.bank.pads.kick.tune, 5)
  controls.handle(press(','))
  t.is(machine.bank.pads.kick.tune, 4)
})

test('commands act once per press, but held arrows repeat', (t) => {
  const { machine } = makeMachine()
  const controls = new Controls({ machine, initialView: 'steps' })
  controls.handle(press('=', { type: 'press' }))
  controls.handle(press('=', { type: 'repeat' }))
  controls.handle(press('=', { type: 'release' }))
  t.is(machine.bank.tempo, 102)
  controls.handle(press('b', { type: 'press' }))
  controls.handle(press('b', { type: 'repeat' }))
  t.true(machine.getState().metronome)
  controls.handle(named('down', { type: 'repeat' }))
  t.is(controls.getState().cursor.track, 1)
})

test('number keys pick and copy patterns', (t) => {
  const { machine } = makeMachine()
  const controls = new Controls({ machine })
  controls.handle(press('3'))
  t.is(machine.bank.current, 2)
  controls.handle(press('8', { shift: true }))
  t.deepEqual(machine.bank.patterns[7], machine.bank.patterns[2])
})

test('space plays, enter records, undo keys work', (t) => {
  const { machine } = makeMachine()
  const controls = new Controls({ machine })
  controls.handle(named('space'))
  t.true(machine.getState().playing)
  controls.handle(named('space'))
  t.false(machine.getState().playing)
  controls.handle(named('return'))
  t.true(machine.getState().recording)
  controls.handle(named('return'))
  controls.handle(named('space'))
  controls.handle(press('\\', { type: 'press' }))
  controls.handle(press('\\', { type: 'press' }))
  t.true(
    machine.currentPattern.tracks.every((row) =>
      row.every((level) => level === 0)
    )
  )
  controls.handle(press('u'))
  t.false(
    machine.currentPattern.tracks.every((row) =>
      row.every((level) => level === 0)
    )
  )
})

test('Ctrl+Z stops playing and recording, then suspends', (t) => {
  const { machine } = makeMachine()
  let suspended = 0
  const controls = new Controls({
    machine,
    onSuspend() {
      t.false(machine.getState().playing)
      t.false(machine.getState().recording)
      suspended++
    },
  })
  controls.handle(named('return'))
  t.true(machine.getState().recording)
  controls.handle(press('.'))
  controls.handle(press('z', { ctrl: true }))
  t.is(suspended, 1)
})

test('9 exports through the callback', (t) => {
  const { machine } = makeMachine()
  let calls = 0
  const controls = new Controls({
    machine,
    onExport() {
      calls++
      return 'Saved it'
    },
  })
  controls.handle(press('9'))
  t.is(calls, 1)
  t.is(machine.getState().message, 'Saved it')
})

test('pad names shorten to fit, and say when the pad is muted', (t) => {
  t.is(padLabel('cowbell', 10, false), 'Cowbell')
  t.is(padLabel('cowbell', 5, false), 'Bell')
  t.is(padLabel('cowbell', 6, true), 'Bell M')
  t.is(padLabel('cowbell', 5, true), 'CB M')
  t.is(padLabel('highTom', 5, false), 'HiTom')
  // A kick is a bass drum, BD, as on drum machines.
  t.is(padLabel('kick', 3, true), 'BD')
})

test('the grid draws one column per step when narrow', (t) => {
  const { machine } = makeMachine()
  const props = {
    pattern: machine.currentPattern,
    cursor: undefined,
    playhead: undefined,
    active: new Set<number>(),
    settings: machine.bank.pads,
    firstStep: 0,
    steps: 16,
  }
  const wide = render(<Grid {...props} />)
  const narrow = render(<Grid {...props} narrow />)
  const widest = (frame = '') =>
    Math.max(...frame.split('\n').map((line) => line.trimEnd().length))
  t.is(widest(wide.lastFrame()), gridWidth(16, false))
  t.is(widest(narrow.lastFrame()), gridWidth(16, true))
  wide.unmount()
  narrow.unmount()
})

test('a start-up problem stays until Esc, marked, and the help lists it', async (t) => {
  const { machine, time } = makeMachine()
  machine.showProblem('Sound: pacat failed')
  const app = render(
    <App machine={machine} outputName="test" outputKind="silent" />
  )
  const shown = () => app.lastFrame()?.includes('! Sound: pacat failed')
  t.true(await until(shown))
  // Note keys and other keys leave it.
  app.stdin.write('z')
  app.stdin.write('b')
  t.true(await until(() => machine.getState().metronome))
  // B's "Click on" shows over the problem for 4 s, then it comes back.
  t.true(await until(() => app.lastFrame()?.includes('Click on')))
  time.advance(4.5)
  machine.setOutputName('test')
  t.true(await until(shown))
  app.stdin.write('\u{1B}')
  t.true(await until(() => !app.lastFrame()?.includes('Sound: pacat')))
  // The help's notes list it again, on its last page.
  app.stdin.write('?')
  app.stdin.write('\u{1B}[6~'.repeat(5))
  t.true(await until(shown))
  app.unmount()
})

test('the header shows the count-in, then the take bar', async (t) => {
  const { lastFrame, machine, time, unmount } = renderApp()
  machine.toggleRecord()
  await delay(20)
  t.regex(lastFrame()!, /● REC {2}count-in 4/v)
  // The count-in bar ends and recording starts on the downbeat.
  time.advance(2.6)
  await delay(20)
  t.notRegex(lastFrame()!, /count-in/v)
  t.regex(lastFrame()!, /● REC bar 1/v)
  machine.stop()
  await delay(20)
  // Still armed: REC stays, with no bar.
  t.regex(lastFrame()!, /● REC/v)
  t.notRegex(lastFrame()!, /bar 1/v)
  unmount()
})

test('Backspace takes back a recorded hit and says which', (t) => {
  const time = new FakeTime()
  const machine = new DrumMachine({
    output: new RecordingOutput(time.clock),
    bank: createBank(),
    timers: time.timers,
    countIn: 0,
  })
  const controls = new Controls({ machine })
  controls.handle({ ...press(''), name: 'backspace' })
  t.regex(machine.getState().message ?? '', /No recorded hits/v)
  controls.handle(press('\\', { type: 'press' }))
  controls.handle(press('\\', { type: 'press' }))
  t.true(isEmpty(machine.currentPattern))
  machine.toggleRecord()
  time.advance(0.01)
  machine.padDown(0)
  t.is(getStep(machine.currentPattern, 0, 0), 2)
  controls.handle({ ...press(''), name: 'backspace' })
  t.is(getStep(machine.currentPattern, 0, 0), 0)
  t.is(machine.getState().message, 'Took back a Kick hit')
})

test('Backspace takes back the last recorded hit on screen and leaves the row', async (t) => {
  const { stdin, lastFrame, machine, time, unmount } = renderApp()
  await delay(20)
  const before = machine.currentPattern.tracks.map((row) => [...row])
  stdin.write('\u{7F}') // Backspace, with nothing recorded
  await delay(20)
  t.regex(lastFrame() ?? '', /No recorded hits to take back/v)
  t.deepEqual(machine.currentPattern.tracks, before)
  machine.toggleCountIn()
  machine.toggleRecord()
  time.advance(0.01)
  machine.padDown(SNARE)
  t.not(getStep(machine.currentPattern, SNARE, 0), 0)
  stdin.write('\u{7F}')
  await delay(20)
  t.true((lastFrame() ?? '').includes('Took back a Snare hit'))
  t.deepEqual(machine.currentPattern.tracks, before)
  // \ still clears the whole pattern on the Pads screen.
  stdin.write('\\')
  await delay(200)
  t.true((lastFrame() ?? '').includes('Press \\ again to clear pattern 1'))
  // Without key events, a second press waits a moment to be sure it isn't
  // the key held down.
  stdin.write('\\')
  t.true(await until(() => (lastFrame() ?? '').includes('Cleared pattern 1')))
  t.true(
    machine.currentPattern.tracks.every((row) =>
      row.every((level) => level === 0)
    )
  )
  unmount()
})

test('Ctrl+Y brings back on screen what Backspace took back, and Y stays redo', async (t) => {
  const { stdin, lastFrame, machine, time, unmount } = renderApp()
  await delay(20)
  stdin.write('\u{19}') // Ctrl+Y, with nothing taken back
  await delay(20)
  t.regex(lastFrame() ?? '', /Nothing to bring back/v)
  machine.toggleCountIn()
  machine.toggleRecord()
  time.advance(0.01)
  machine.padDown(SNARE)
  const recorded = machine.currentPattern.tracks.map((row) => [...row])
  stdin.write('\u{7F}')
  await delay(20)
  t.true((lastFrame() ?? '').includes('Took back a Snare hit'))
  stdin.write('\u{19}')
  await delay(20)
  t.true((lastFrame() ?? '').includes('Brought back a Snare hit'))
  t.deepEqual(machine.currentPattern.tracks, recorded)
  // Plain Y is redo, with nothing undone here.
  stdin.write('y')
  await delay(20)
  t.true((lastFrame() ?? '').includes('Nothing to redo'))
  t.deepEqual(machine.currentPattern.tracks, recorded)
  unmount()
})

test('page marks show the page on screen and the playhead page', (t) => {
  t.is(pageMarks(64, 16, 1, undefined), '▫▪▫▫')
  t.is(pageMarks(64, 16, 1, 40), '▫▪▸▫')
  // On the page shown, the playhead adds no second mark.
  t.is(pageMarks(64, 16, 2, 40), '▫▫▪▫')
  t.is(pageMarks(24, 16, 0, undefined), '▪▫')
  t.is(pageText(16, 16, 64), 'steps 17–32 of 64')
  t.is(pageText(16, 16, 24), 'steps 17–24 of 24')
})

test('narrow beat numbers past 9 spill onto the next step', (t) => {
  t.is(beatLabel(36, false, true), '1')
  t.is(beatLabel(37, false, true), '0')
  t.is(beatLabel(37, true, true), '▼')
  t.is(beatLabel(38, false, true), ' ')
  t.is(beatLabel(36, false, false), '10')
  t.is(beatLabel(37, false, false), '  ')
})

test('the steps screen says which part of a long pattern is shown', async (t) => {
  const { stdin, lastFrame, machine, unmount } = renderApp()
  while (machine.currentPattern.length < 64) {
    machine.cycleLength()
  }

  await delay(20)
  stdin.write('\t')
  await delay(20)
  t.true(lastFrame()?.includes('steps 1–16 of 64'))
  t.true(lastFrame()?.includes('▪▫▫▫'))
  for (let step = 0; step < 16; step++) {
    stdin.write('\u{1B}[C')
    // eslint-disable-next-line no-await-in-loop
    await delay(5)
  }

  await delay(20)
  t.true(lastFrame()?.includes('steps 17–32 of 64'))
  t.true(lastFrame()?.includes('▫▪▫▫'))
  t.false(lastFrame()?.includes('64 steps'))
  unmount()
})

test('the grid corner gives the range when the header has no room', (t) => {
  const { machine } = makeMachine()
  while (machine.currentPattern.length < 64) {
    machine.cycleLength()
  }

  const props = {
    pattern: machine.currentPattern,
    cursor: undefined,
    playhead: 5,
    active: new Set<number>(),
    settings: machine.bank.pads,
    firstStep: 32,
    steps: 16,
    narrow: true,
  }
  const plain = render(<Grid {...props} />)
  const ranged = render(<Grid {...props} showRange />)
  t.true(plain.lastFrame()?.split('\n', 1)[0]?.startsWith('▸▫▪▫  '))
  t.true(ranged.lastFrame()?.split('\n', 1)[0]?.startsWith('▸▫▪▫ 33–48 '))
  plain.unmount()
  ranged.unmount()
})

test('sound bars mark the normal level and the centre of tune', (t) => {
  const pad = { level: 1, pan: 0, tune: 0, decay: 1, mute: false }
  // 100% fills up to the tick; the dots are room to boost.
  t.is(parameterText('level', pad), '██████│··· 100%')
  t.is(parameterText('level', { ...pad, level: 0.95 }), '█████░│···  95%')
  t.is(parameterText('level', { ...pad, level: 1.05 }), '██████│█·· 105%')
  t.is(parameterText('level', { ...pad, level: 1.5 }), '██████│███ 150%')
  t.is(parameterText('level', { ...pad, level: 0 }), '░░░░░░│···   0%')
  t.is(parameterText('tune', pad), '░░░░│░░░░   0 st')
  t.is(parameterText('tune', { ...pad, tune: 4 }), '░░░░│██░░  +4 st')
  t.is(parameterText('tune', { ...pad, tune: -12 }), '████│░░░░ -12 st')
  t.is(parameterText('decay', pad), '██████████ 100%')
  t.is(parameterText('decay', { ...pad, decay: 0.5 }), '█████░░░░░  50%')
  // Every number still fits an 80-column window, and the sample too in a
  // 100-column one.
  t.true(NUMBERS_WIDTH <= 78)
  t.true(SOUNDS_WIDTH <= 98)
})

test('pads show their row of the pattern when there is room', (t) => {
  // 100x30: pads widen to fit 16 steps and the gaps between beats.
  t.deepEqual(
    padsLayout({ inner: 98, compact: false, length: 16, stepsPerPage: 16 }),
    { width: 23, rows: true, steps: 16 }
  )
  // Short windows have no line for it, and keep the old pads.
  t.deepEqual(
    padsLayout({ inner: 98, compact: true, length: 16, stepsPerPage: 16 }),
    { width: 16, rows: false, steps: 16 }
  )
  // 80 columns: too narrow for 16 steps, wide enough for 12.
  t.false(
    padsLayout({ inner: 78, compact: false, length: 16, stepsPerPage: 16 }).rows
  )
  t.deepEqual(
    padsLayout({ inner: 78, compact: false, length: 12, stepsPerPage: 16 }),
    { width: 18, rows: true, steps: 16 }
  )
  // Wide windows page the Steps screen by 32; pads fall back to 16.
  t.deepEqual(
    padsLayout({ inner: 118, compact: false, length: 64, stepsPerPage: 32 }),
    { width: 23, rows: true, steps: 16 }
  )
  t.true(
    padsLayout({ inner: 178, compact: false, length: 64, stepsPerPage: 32 })
      .rows
  )
  t.is(
    padsLayout({ inner: 178, compact: false, length: 64, stepsPerPage: 32 })
      .steps,
    32
  )
})

test('a pad row draws one column a step, beats apart', (t) => {
  const { machine } = makeMachine()
  machine.toggleMute(KICK)
  const pattern = machine.currentPattern
  t.is(padRowText(pattern, KICK, 0, 8), '█··· ▓···')
  const pads = render(
    <Pads
      active={new Set()}
      selected={KICK}
      settings={machine.bank.pads}
      width={23}
      rows={{ pattern, firstStep: 0, steps: 16, playhead: 3 }}
    />
  )
  const frame = pads.lastFrame() ?? ''
  t.true(frame.includes(padRowText(pattern, KICK, 0, 16)))
  // With the row in the way, a muted pad says so beside its name.
  t.true(frame.includes('Kick M'))
  t.false(frame.includes('muted'))
  pads.unmount()
})

test('the row tools redraw the Steps grid and say what they did', async (t) => {
  const { stdin, lastFrame, machine, unmount } = renderApp()
  await delay(20)
  stdin.write('\t')
  await delay(20)
  const kickLine = () =>
    (lastFrame() ?? '').split('\n').find((line) => line.includes('Kick')) ?? ''
  const before = kickLine()
  stdin.write('>')
  await delay(20)
  t.not(kickLine(), before)
  stdin.write('<')
  await delay(20)
  t.is(kickLine(), before)
  stdin.write('P')
  await delay(20)
  t.true(lastFrame()?.includes('Copied the Kick row (P pastes it)'))
  stdin.write('\\')
  await delay(200)
  stdin.write('\\')
  t.true(
    await until(() =>
      machine.currentPattern.tracks[KICK]!.every((level) => level === 0)
    )
  )
  stdin.write('h')
  await delay(20)
  stdin.write('h')
  await delay(20)
  t.true(lastFrame()?.includes('Kick: 2 hits spread over 16 steps'))
  t.is(getStep(machine.currentPattern, KICK, 0), 2)
  t.is(getStep(machine.currentPattern, KICK, 8), 2)
  stdin.write('p')
  await delay(20)
  t.is(kickLine(), before)
  unmount()
})

test('a window too small says so, and only Esc, Ctrl+Z and Ctrl+C act', async (t) => {
  const { stdin, stdout, lastFrame, machine, output, unmount } = renderApp()
  resize(stdout, 40, 16)
  t.true(await until(() => lastFrame()?.includes('needs a bigger window')))
  // Nothing plays, so it doesn't say the beat keeps playing.
  t.false(lastFrame()?.includes('keeps playing'))
  stdin.write(' ')
  stdin.write('z')
  await delay(100)
  t.false(machine.getState().playing)
  t.deepEqual(output.ids(), [])
  machine.play()
  t.true(await until(() => lastFrame()?.includes('The beat keeps playing.')))
  // Esc still silences.
  stdin.write('\u{1B}')
  t.true(await until(() => output.stopped > 0))
  unmount()
})

test('step keys on the Pads screen go to the Steps screen and act there', (t) => {
  for (const [key, change] of [
    ['.', {}],
    [',', {}],
    [';', {}],
    ["'", {}],
    ['.', { shift: true }],
  ] as const) {
    const { machine } = makeMachine()
    const controls = new Controls({ machine })
    const before = machine.currentPattern
    controls.handle(press(key, change))
    const name: string = key
    t.is(controls.getState().view, 'steps', name)
    t.not(machine.currentPattern, before, name)
  }

  // The pads still play, and other keys leave the screen alone.
  const { machine } = makeMachine()
  const controls = new Controls({ machine })
  controls.handle(press('z'))
  controls.handle(press('m'))
  t.is(controls.getState().view, 'pads')
})
