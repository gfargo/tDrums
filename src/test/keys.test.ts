import { isDeepStrictEqual } from 'node:util'
import test from 'ava'
import {
  describeKeyDifference,
  helpRows,
  keyClashes,
  SHARED_KEYS,
  unexpectedKeyDifferences,
} from '@gfargo/tsoundkit/keymap'
import { FakeTime, delay, keyPress, namedKey } from '@gfargo/tsoundkit/testing'
import { createBank } from '../bank.js'
import { PADS } from '../drums/pads.js'
import { DrumMachine } from '../machine.js'
import { getStep, isEmpty } from '../sequencer/pattern.js'
import { Controls, VIEWS, type View } from '../ui/controls.js'
import { helpSections } from '../ui/help.js'
import { APP_KEYS, KEYS, sharedAction } from '../ui/keys.js'
import { RecordingOutput } from './helpers.js'

const KICK = PADS.findIndex((pad) => pad.id === 'kick')
const SNARE = PADS.findIndex((pad) => pad.id === 'snare')
const NOTHING_TO_TAKE_BACK =
  'No recorded hits to take back (U undoes the last change)'

const setup = (initialView: View = 'pads') => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock)
  const machine = new DrumMachine({
    output,
    bank: createBank(),
    timers: time.timers,
    countIn: 0,
  })
  let exports = 0
  const controls = new Controls({
    machine,
    initialView,
    onExport() {
      exports++
      return 'exported'
    },
  })
  return { time, machine, controls, exports: () => exports }
}

test("tDrums's keys differ from the shared ones only as tSoundKit lists", (t) => {
  // Other apps included, so a key that does one job here and another
  // there fails until tSoundKit lists it with a reason.
  const unexpected = unexpectedKeyDifferences('tdrums', KEYS, APP_KEYS)
  t.deepEqual(
    unexpected,
    [],
    unexpected
      .map(({ status, difference }) =>
        [status, describeKeyDifference(difference)].join(': ')
      )
      .join('\n')
  )
})

test('no tDrums key lands on a shared one, and no two shared keys clash', (t) => {
  t.deepEqual(keyClashes(KEYS), [])
  t.deepEqual(keyClashes({ ...KEYS, ...APP_KEYS }), [])
})

test('the shared keys tDrums keeps where the other apps have them', (t) => {
  for (const action of [
    'record',
    'playStop',
    'tempoDown',
    'tempoUp',
    'bringBack',
    'silence',
    'suspend',
    'quit',
  ] as const) {
    t.deepEqual(
      KEYS[action]?.keys,
      SHARED_KEYS[action].keys,
      `${action} keeps its key`
    )
  }

  // Not in tDrums: no layers, and steps are always on the grid.
  t.is(KEYS.takeBackLayer, undefined)
  t.is(KEYS.quantize, undefined)
  t.is(sharedAction(keyPress('8')), undefined)
  t.is(sharedAction(keyPress('5')), undefined)
})

test('every shared key the readme names is still on its action here', (t) => {
  // The readme says these are on the same keys as in the other apps, with
  // tDrums's own keys beside some of them. Only the click moves (to B), and
  // tDrums has no layers or grid.
  for (const action of [
    'record',
    'playStop',
    'takeBackNote',
    'bringBack',
    'clear',
    'tempoDown',
    'tempoUp',
    'tapTempo',
    'exportMidi',
    'help',
    'silence',
    'suspend',
  ] as const) {
    for (const binding of SHARED_KEYS[action].keys) {
      t.true(
        KEYS[action]?.keys.some((key) => isDeepStrictEqual(key, binding)),
        `${action} keeps ${JSON.stringify(binding)}`
      )
    }
  }

  t.deepEqual(KEYS.click?.keys, [{ char: 'b' }])
})

test('the shared tap, export, clear and help keys are the same as in the other apps', (t) => {
  t.is(sharedAction(keyPress('0')), 'tapTempo')
  t.is(sharedAction(keyPress('t')), undefined)
  t.is(sharedAction(keyPress('t', { shift: true })), undefined)
  t.is(sharedAction(keyPress('9')), 'exportMidi')
  t.is(sharedAction(keyPress('o')), undefined)
  t.is(sharedAction(keyPress('\\', { type: 'press' })), 'clear')
  t.is(sharedAction(keyPress('\\', { shift: true })), undefined)
  t.is(sharedAction(keyPress('/', { shift: true })), 'help')
  t.is(sharedAction(keyPress('/')), 'help')
  t.is(sharedAction(keyPress('b')), 'click')
  t.is(sharedAction(keyPress('u', { shift: true })), undefined)
  t.is(sharedAction(keyPress('u')), undefined)
  // Backspace takes back a hit, as in tPiano and tBand; with Shift it would
  // take back a layer there, and tDrums has none.
  t.is(sharedAction(namedKey('backspace')), 'takeBackNote')
  t.is(sharedAction(namedKey('backspace', { shift: true })), undefined)
  // Ctrl makes a different key; Alt is read as the key itself, as before.
  t.is(sharedAction(keyPress('t', { ctrl: true })), undefined)
  t.is(sharedAction(keyPress('t', { meta: true })), undefined)
  t.is(sharedAction(keyPress('z', { ctrl: true })), 'suspend')
  // Ctrl+Y brings back a hit; plain Y stays tDrums's own redo.
  t.is(sharedAction(keyPress('y', { ctrl: true })), 'bringBack')
  t.is(sharedAction(keyPress('y')), undefined)
  t.is(sharedAction(keyPress('y', { shift: true })), undefined)
})

test('0 taps the tempo, and T no longer does', (t) => {
  const { time, machine, controls } = setup()
  controls.handle(keyPress('0'))
  time.advance(0.5)
  controls.handle(keyPress('0'))
  t.is(machine.bank.tempo, 120)
  time.advance(0.6)
  controls.handle(keyPress('0'))
  t.is(machine.bank.tempo, 109)
  // T is not a tap: the tempo stays and no tap is counted.
  time.advance(0.1)
  controls.handle(keyPress('t'))
  t.is(machine.bank.tempo, 109)
})

test('B turns the click on and off; 5 and 8 still pick patterns', (t) => {
  const { machine, controls } = setup()
  controls.handle(keyPress('b'))
  t.true(machine.getState().metronome)
  controls.handle(keyPress('5'))
  t.is(machine.bank.current, 4)
  t.true(machine.getState().metronome)
  controls.handle(keyPress('8'))
  t.is(machine.bank.current, 7)
  controls.handle(keyPress('b'))
  t.false(machine.getState().metronome)
})

test('9 exports, and O no longer does', (t) => {
  const { machine, controls, exports } = setup()
  controls.handle(keyPress('9'))
  t.is(exports(), 1)
  t.is(machine.getState().message, 'exported')
  controls.handle(keyPress('o'))
  controls.handle(keyPress('o', { shift: true }))
  t.is(exports(), 1)
  // Shift+9 is not the export key.
  controls.handle(keyPress('9', { shift: true }))
  t.is(exports(), 1)
})

test('\\ clears the row on Steps and the pattern on Pads, on a second press', (t) => {
  const { machine, controls } = setup('steps')
  t.false(isEmpty(machine.currentPattern))
  t.not(getStep(machine.currentPattern, 0, 0), 0)
  controls.handle(keyPress('\\', { type: 'press' }))
  t.not(getStep(machine.currentPattern, 0, 0), 0)
  t.is(machine.getState().message, 'Press \\ again to clear the Kick row')
  controls.handle(keyPress('\\', { type: 'press' }))
  t.is(getStep(machine.currentPattern, 0, 0), 0)
  t.false(isEmpty(machine.currentPattern))
  t.is(
    machine.getState().message,
    'Cleared the Kick row · Backspace brings it back'
  )
  controls.handle(keyPress('u'))
  t.not(getStep(machine.currentPattern, 0, 0), 0)
  t.is(
    machine.getState().message,
    'Brought back the Kick row · Ctrl+Y clears it again'
  )
  controls.handle(namedKey('tab', { shift: true }))
  t.is(controls.getState().view, 'pads')
  controls.handle(keyPress('\\', { type: 'press' }))
  t.false(isEmpty(machine.currentPattern))
  t.is(machine.getState().message, 'Press \\ again to clear pattern 1')
  controls.handle(keyPress('\\', { type: 'press' }))
  t.true(isEmpty(machine.currentPattern))
  // Backspace brings a clear back, and Ctrl+Y clears it again.
  controls.handle(namedKey('backspace'))
  t.false(isEmpty(machine.currentPattern))
  t.is(
    machine.getState().message,
    'Brought back pattern 1 · Ctrl+Y clears it again'
  )
  controls.handle(keyPress('y', { ctrl: true }))
  t.true(isEmpty(machine.currentPattern))
  t.is(
    machine.getState().message,
    'Cleared pattern 1 · Backspace brings it back'
  )
  controls.handle(keyPress('u'))
  t.false(isEmpty(machine.currentPattern))
})

test('the question to clear lapses after a few seconds', async (t) => {
  const { machine, controls } = setup('steps')
  controls.handle(keyPress('\\', { type: 'press' }))
  t.regex(machine.getState().message ?? '', /^Press/v)
  // Held down, the key repeats: that never confirms.
  controls.handle(keyPress('\\', { type: 'repeat' }))
  t.not(getStep(machine.currentPattern, 0, 0), 0)
  await delay(3100)
  t.is(machine.getState().message, undefined)
  controls.handle(keyPress('\\', { type: 'press' }))
  t.not(getStep(machine.currentPattern, 0, 0), 0)
  t.regex(machine.getState().message ?? '', /^Press/v)
})

test('another key calls off the question about clearing, and an empty row or pattern says so', (t) => {
  const { machine, controls } = setup('steps')
  controls.handle(keyPress('\\', { type: 'press' }))
  controls.handle(keyPress('b'))
  t.is(machine.getState().message, 'Click on')
  controls.handle(keyPress('\\', { type: 'press' }))
  t.false(isEmpty(machine.currentPattern))
  controls.handle(keyPress('\\', { type: 'press' }))
  controls.handle(keyPress('\\', { type: 'press' }))
  t.is(machine.getState().message, 'Kick is empty already')
  controls.handle(namedKey('tab', { shift: true }))
  controls.handle(keyPress('\\', { type: 'press' }))
  controls.handle(keyPress('\\', { type: 'press' }))
  t.true(isEmpty(machine.currentPattern))
  controls.handle(keyPress('\\', { type: 'press' }))
  t.is(machine.getState().message, 'Pattern 1 is empty already')
})

test('Backspace and Shift+Backspace no longer clear, on any screen', (t) => {
  for (const view of VIEWS) {
    const { machine, controls } = setup(view)
    const before = structuredClone(machine.currentPattern)
    controls.handle(namedKey('backspace'))
    controls.handle(namedKey('backspace', { shift: true }))
    controls.handle(namedKey('backspace', { meta: true }))
    t.deepEqual(machine.currentPattern, before, view)
    t.is(machine.getState().message, NOTHING_TO_TAKE_BACK, view)
  }
})

test('Backspace takes back the last hit on every screen, and Shift+U does not', (t) => {
  for (const view of VIEWS) {
    for (const key of [namedKey('backspace')]) {
      const { time, machine, controls } = setup(view)
      controls.handle(keyPress('\\', { type: 'press' }))
      controls.handle(keyPress('\\', { type: 'press' }))
      machine.toggleRecord()
      time.advance(0.01)
      machine.padDown(KICK)
      time.advance(0.25)
      machine.padDown(SNARE)
      const name = `${key.name ?? 'Shift+U'} on ${view}`
      t.not(getStep(machine.currentPattern, KICK, 0), 0, name)
      t.not(getStep(machine.currentPattern, SNARE, 2), 0, name)
      controls.handle(key)
      t.is(machine.getState().message, 'Took back a Snare hit', name)
      t.is(getStep(machine.currentPattern, SNARE, 2), 0, name)
      t.not(getStep(machine.currentPattern, KICK, 0), 0, name)
      controls.handle(key)
      t.is(machine.getState().message, 'Took back a Kick hit', name)
      t.is(getStep(machine.currentPattern, KICK, 0), 0, name)
      controls.handle(key)
      t.is(machine.getState().message, NOTHING_TO_TAKE_BACK, name)
    }
  }
})

const recordKickAndSnare = ({ time, machine }: ReturnType<typeof setup>) => {
  machine.toggleRecord()
  time.advance(0.01)
  machine.padDown(KICK)
  time.advance(0.25)
  machine.padDown(SNARE)
}

test('Ctrl+Y brings back the hits Backspace took back, newest taken first', (t) => {
  for (const view of VIEWS) {
    const context = setup(view)
    const { machine, controls } = context
    controls.handle(keyPress('\\', { type: 'press' }))
    controls.handle(keyPress('\\', { type: 'press' }))
    recordKickAndSnare(context)
    const recorded = structuredClone(machine.currentPattern)
    controls.handle(namedKey('backspace'))
    controls.handle(namedKey('backspace'))
    t.is(getStep(machine.currentPattern, KICK, 0), 0, view)
    t.is(getStep(machine.currentPattern, SNARE, 2), 0, view)
    controls.handle(keyPress('y', { ctrl: true }))
    t.is(machine.getState().message, 'Brought back a Kick hit', view)
    t.not(getStep(machine.currentPattern, KICK, 0), 0, view)
    t.is(getStep(machine.currentPattern, SNARE, 2), 0, view)
    controls.handle(keyPress('y', { ctrl: true }))
    t.is(machine.getState().message, 'Brought back a Snare hit', view)
    t.deepEqual(machine.currentPattern, recorded, view)
    controls.handle(keyPress('y', { ctrl: true }))
    t.is(machine.getState().message, 'Nothing to bring back', view)
    t.deepEqual(machine.currentPattern, recorded, view)
    // What came back can be taken back again.
    controls.handle(namedKey('backspace'))
    t.is(machine.getState().message, 'Took back a Snare hit', view)
  }
})

test('Ctrl+Y with nothing taken back says so and changes nothing', (t) => {
  const context = setup()
  const { machine, controls } = context
  controls.handle(keyPress('y', { ctrl: true }))
  t.is(machine.getState().message, 'Nothing to bring back')
  recordKickAndSnare(context)
  const before = structuredClone(machine.currentPattern)
  controls.handle(keyPress('y', { ctrl: true }))
  t.is(machine.getState().message, 'Nothing to bring back')
  t.deepEqual(machine.currentPattern, before)
})

test('a new recorded hit leaves nothing to bring back', (t) => {
  const context = setup()
  const { time, machine, controls } = context
  controls.handle(keyPress('\\', { type: 'press' }))
  controls.handle(keyPress('\\', { type: 'press' }))
  recordKickAndSnare(context)
  controls.handle(namedKey('backspace'))
  time.advance(0.25)
  machine.padDown(KICK)
  controls.handle(keyPress('y', { ctrl: true }))
  t.is(machine.getState().message, 'Nothing to bring back')
  t.is(getStep(machine.currentPattern, SNARE, 2), 0)
})

test('Ctrl+Y is not Y: Y still redoes what U undid, and Ctrl+Y does not', (t) => {
  const { machine, controls } = setup('steps')
  controls.handle(keyPress('.'))
  const changed = structuredClone(machine.currentPattern)
  controls.handle(keyPress('u'))
  t.is(machine.getState().message, 'Undid Kick, step 1 · Y redoes it')
  t.notDeepEqual(machine.currentPattern, changed)
  controls.handle(keyPress('y', { ctrl: true }))
  t.is(machine.getState().message, 'Nothing to bring back')
  t.notDeepEqual(machine.currentPattern, changed)
  controls.handle(keyPress('y'))
  t.is(machine.getState().message, 'Redid Kick, step 1')
  t.deepEqual(machine.currentPattern, changed)
})

test('with hit-by-hit undo off, Ctrl+Y redoes as Backspace undoes', (t) => {
  const time = new FakeTime()
  const machine = new DrumMachine({
    output: new RecordingOutput(time.clock),
    bank: createBank(),
    timers: time.timers,
    countIn: 0,
    undoHits: 0,
  })
  const controls = new Controls({ machine })
  controls.handle(keyPress('\\', { type: 'press' }))
  controls.handle(keyPress('\\', { type: 'press' }))
  controls.handle(namedKey('backspace'))
  t.false(isEmpty(machine.currentPattern))
  controls.handle(keyPress('y', { ctrl: true }))
  t.true(isEmpty(machine.currentPattern))
})

test('? and / both open the help, and Esc closes it', (t) => {
  const { controls } = setup()
  controls.handle(keyPress('/', { shift: true }))
  t.true(controls.getState().showHelp)
  controls.handle(keyPress('/'))
  t.false(controls.getState().showHelp)
  controls.handle(keyPress('/'))
  controls.handle(namedKey('escape'))
  t.false(controls.getState().showHelp)
})

test('the help lists the shared keys from the key map', (t) => {
  const rows = helpSections().flatMap(([, keys]) => keys)
  const has = (keys: string, label: string) =>
    rows.some(([key, what]) => key === keys && what === label)
  const labels = new Map(
    helpRows(KEYS).map((row) => [row.action, row] as const)
  )
  for (const action of [
    'playStop',
    'record',
    'tapTempo',
    'exportMidi',
    'silence',
    'help',
    'suspend',
    'quit',
  ] as const) {
    const row = labels.get(action)!
    t.true(has(row.keys, row.label), `${action} is in the help`)
  }

  // The help row for \\ says it takes two presses.
  t.true(has(labels.get('clear')!.keys, 'clear (press twice)'))
  t.true(has('U  Y', 'undo / redo'))
  t.true(has('Backspace', 'take back a hit or clear'))
  // Ctrl+Y sits on the row under Backspace, which it undoes.
  const backspace = rows.findIndex(([key]) => key === 'Backspace')
  t.deepEqual(rows[backspace + 1], [
    labels.get('bringBack')!.keys,
    labels.get('bringBack')!.label,
  ])
  t.deepEqual(rows[backspace + 1], ['Ctrl+Y', 'redo what Backspace undid'])
  t.true(has('0', 'tap the tempo'))
  t.true(has('9', 'export WAV and MIDI'))
  t.true(has('?, /', 'this help'))
  t.true(rows.some(([key]) => key === 'G  B  N'))
})

test('< and > shift the row on the Steps screen, and U puts it back', (t) => {
  const { machine, controls } = setup('steps')
  const row = () => machine.currentPattern.tracks[0]!.slice(0, 16)
  const before = row()
  controls.handle(keyPress('.', { shift: true }))
  t.deepEqual(row(), [before.at(-1), ...before.slice(0, -1)])
  controls.handle(keyPress(',', { shift: true }))
  controls.handle(keyPress(',', { shift: true }))
  t.deepEqual(row(), [...before.slice(1), before[0]])
  for (let undo = 0; undo < 3; undo++) {
    controls.handle(keyPress('u'))
  }

  t.deepEqual(row(), before)
  // Elsewhere Shift still means what it did: a bigger change on Sounds.
  controls.handle(namedKey('tab'))
  controls.handle(keyPress('.', { shift: true }))
  t.deepEqual(row(), before)
  t.is(machine.bank.pads.kick.level, 1.2)
})

test('Shift+P copies a row and P pastes it onto another', (t) => {
  const { machine, controls } = setup('steps')
  controls.handle(keyPress('p'))
  t.is(machine.getState().message, 'Nothing copied yet (Shift+P copies a row)')
  const kick = machine.currentPattern.tracks[0]!.slice(0, 16)
  controls.handle(keyPress('p', { shift: true }))
  t.is(machine.getState().message, 'Copied the Kick row (P pastes it)')
  controls.handle(namedKey('down'))
  controls.handle(keyPress('p'))
  t.deepEqual(machine.currentPattern.tracks[1]!.slice(0, 16), kick)
  t.is(
    machine.getState().message,
    'Pasted the Kick row onto Snare (U undoes it)'
  )
  // The copy survives a pattern switch, so a row can go to another pattern.
  controls.handle(keyPress('2'))
  controls.handle(keyPress('p'))
  t.deepEqual(machine.currentPattern.tracks[1]!.slice(0, 16), kick)
  controls.handle(keyPress('u'))
  t.notDeepEqual(machine.currentPattern.tracks[1]!.slice(0, 16), kick)
})

test('H spreads one more hit evenly over the row, Shift+H one fewer', (t) => {
  const { machine, controls } = setup('steps')
  controls.handle(keyPress('\\', { type: 'press' }))
  controls.handle(keyPress('\\', { type: 'press' }))
  const row = () =>
    machine.currentPattern.tracks[0]!.slice(0, 16)
      .map((level) => (level > 0 ? 'x' : '.'))
      .join('')
  controls.handle(keyPress('h'))
  controls.handle(keyPress('h'))
  controls.handle(keyPress('h'))
  t.is(row(), 'x.....x....x....')
  t.is(machine.getState().message, 'Kick: 3 hits spread over 16 steps')
  controls.handle(keyPress('h'))
  t.is(row(), 'x...x...x...x...')
  controls.handle(keyPress('h', { shift: true }))
  t.is(row(), 'x.....x....x....')
  controls.handle(keyPress('u'))
  t.is(row(), 'x...x...x...x...')
})

test('the help lists the row tools', (t) => {
  const rows = helpSections().flatMap(([, keys]) => keys)
  for (const key of ['< >', 'Shift+P  P', 'H  Shift+H']) {
    t.true(
      rows.some(([keys]) => keys === key),
      `${key} is in the help`
    )
  }
})

test('Shift+U does nothing now, not even undo', (t) => {
  const { time, machine, controls } = setup('steps')
  controls.handle(keyPress('\\', { type: 'press' }))
  controls.handle(keyPress('\\', { type: 'press' }))
  machine.toggleRecord()
  time.advance(0.01)
  machine.padDown(KICK)
  const before = structuredClone(machine.currentPattern)
  const { message } = machine.getState()
  controls.handle(keyPress('u', { shift: true, type: 'press' }))
  t.deepEqual(machine.currentPattern, before)
  t.is(machine.getState().message, message)
})
