import { FakeTime } from '@gfargo/tsoundkit/testing'
import test from 'ava'
import { createBank } from '../bank.js'
import { padIndex, PADS } from '../drums/pads.js'
import { DrumMachine } from '../machine.js'
import { createPattern, getStep, setStep } from '../sequencer/pattern.js'
import { headerParts } from '../ui/header.js'
import { RecordingOutput } from './helpers.js'

const KICK = padIndex('kick')
const SNARE = padIndex('snare')

const SOUND = { off: false }

const start = () => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock)
  const bank = createBank()
  const patterns = bank.patterns.map(() => createPattern(PADS.length))
  const machine = new DrumMachine({
    output,
    bank: {
      ...bank,
      tempo: 120,
      patterns: patterns.with(0, setStep(patterns[0]!, KICK, 0, 2)),
    },
    timers: time.timers,
    countIn: 0,
  })
  return { machine, output, time }
}

test('the transport buttons play, stop and record', (t) => {
  const { machine, time } = start()
  machine.pressButton('stop')
  t.false(machine.getState().playing)
  machine.pressButton('play')
  machine.pressButton('play')
  t.true(machine.getState().playing)
  machine.pressButton('stop')
  t.false(machine.getState().playing)
  machine.pressButton('record')
  t.true(machine.getState().playing)
  t.true(machine.getState().recording)
  time.advance(0.5)
  machine.padDown(SNARE)
  // Loop ends the take, and the pattern plays on.
  machine.pressButton('loop')
  t.true(machine.getState().playing)
  t.false(machine.getState().recording)
  const recorded = () => {
    const pattern = machine.getState().bank.patterns[0]!
    return Array.from({ length: 16 }, (_, step) =>
      getStep(pattern, SNARE, step)
    ).some((level) => level > 0)
  }

  t.true(recorded())
  machine.pressButton('undo')
  t.false(recorded())
  machine.pressButton('stop')
  machine.pressButton('loop')
  t.true(machine.getState().playing)
  machine.pressButton('restart')
  t.true(machine.getState().playing)
  machine.dispose()
})

test('the track buttons go round the patterns', (t) => {
  const { machine } = start()
  machine.pressButton('nextTrack')
  t.is(machine.getState().bank.current, 1)
  t.is(machine.getState().message, 'Pattern 2')
  machine.pressButton('previousTrack')
  machine.pressButton('previousTrack')
  t.is(
    machine.getState().bank.current,
    machine.getState().bank.patterns.length - 1
  )
  machine.pressButton('nextTrack')
  t.is(machine.getState().bank.current, 0)
  machine.dispose()
})

test('up and down change the kit, and leave the pattern', (t) => {
  const { machine } = start()
  const { kit, current } = machine.getState().bank
  machine.pressButton('next')
  t.not(machine.getState().bank.kit, kit)
  t.is(machine.getState().bank.current, current)
  machine.pressButton('previous')
  t.is(machine.getState().bank.kit, kit)
  machine.dispose()
})

test('the mute button silences every pad, and the click plays on', (t) => {
  const { machine, output, time } = start()
  const kicks = () => output.played.filter(({ id }) => id === 'kick').length
  const clicks = () =>
    output.played.filter(({ id }) => id.startsWith('click')).length
  machine.pressButton('mute')
  machine.pressButton('click')
  machine.pressButton('play')
  time.advance(1)
  machine.padDown(KICK)
  t.is(kicks(), 0)
  t.true(clicks() > 0)
  const text = () =>
    headerParts(machine.getState(), { sound: SOUND })
      .map((part) => part.text)
      .join(' ')
  t.true(text().includes('muted'))
  machine.pressButton('mute')
  machine.padDown(KICK)
  t.is(kicks(), 1)
  t.false(text().includes('muted'))
  machine.dispose()
})

test('the header says which app the controller plays', (t) => {
  const { machine } = start()
  const text = () =>
    headerParts(machine.getState(), { sound: SOUND, midi: ['Launchkey'] })
      .map((part) => part.text)
      .join(' ')
  machine.setPlayingOn('tbass', false)
  t.true(text().includes('midi: on tbass'))
  machine.setPlayingOn('tdrums', true)
  t.true(text().includes('midi: Launchkey'))
  machine.dispose()
})
