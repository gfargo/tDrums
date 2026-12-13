import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import { createBank, type Bank } from '../bank.js'
import { PADS } from '../drums/pads.js'
import { DrumMachine } from '../machine.js'
import { patternFromText } from '../sequencer/pattern.js'
import App from '../ui/app.js'
import { FakeTime, RecordingOutput } from './helpers.js'

const delay = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const KICK = PADS.findIndex((pad) => pad.id === 'kick')
const SNARE = PADS.findIndex((pad) => pad.id === 'snare')
const HAT = PADS.findIndex((pad) => pad.id === 'closedHat')

/**
A machine whose listeners hear of changes only when the test runs what is
waiting, as setImmediate would once the timers due have run. 120 BPM, so a
sixteenth step is 125 ms.
*/
const setup = (change: (bank: Bank) => Bank = (bank) => bank) => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock)
  const waiting: Array<() => void> = []
  const machine = new DrumMachine({
    output,
    bank: change({ ...createBank(), tempo: 120 }),
    timers: time.timers,
    lookahead: 0.1,
    countIn: 0,
    later(callback) {
      waiting.push(callback)
    },
  })
  let heard = 0
  machine.subscribe(() => {
    heard++
  })
  const flush = () => {
    for (const callback of waiting.splice(0)) {
      callback()
    }
  }

  return {
    time,
    output,
    machine,
    flush,
    heard: () => heard,
    waiting: () => waiting.length,
  }
}

const beat = (bank: Bank): Bank => ({
  ...bank,
  current: 0,
  patterns: bank.patterns.with(
    0,
    patternFromText(
      PADS.length,
      { [KICK]: 'x.......', [SNARE]: '....x...', [HAT]: 'x.x.x.x.' },
      8
    )
  ),
})

test('changes made together reach the screen once', (t) => {
  const { machine, flush, heard } = setup()
  machine.toggleMetronome()
  machine.toggleNoteRepeat()
  machine.setTempo(130)
  // The state is up to date at once; only telling the screen waits.
  t.true(machine.getState().metronome)
  t.is(machine.getState().bank.tempo, 130)
  t.is(heard(), 0)
  flush()
  t.is(heard(), 1)
  flush()
  t.is(heard(), 1)
})

test('a step and the pads it lights reach the screen once', (t) => {
  const { machine, time, flush, heard } = setup(beat)
  machine.play()
  flush()
  const before = heard()
  // The first step: the playhead moves, and the kick and hat light.
  time.advance(0.04)
  t.is(machine.getState().step, 0)
  t.deepEqual(new Set(machine.getState().active), new Set([KICK, HAT]))
  flush()
  t.is(heard(), before + 1)
  // Both pads go dark together: once more, not once each.
  time.advance(0.1)
  t.is(machine.getState().active.size, 0)
  flush()
  t.is(heard(), before + 2)
  machine.dispose()
})

test('a whole bar is drawn about once per step, plus once per flash', (t) => {
  const { machine, time, flush, heard } = setup(beat)
  machine.play()
  flush()
  const before = heard()
  // Eight steps of 125 ms, running what waits as often as setImmediate would.
  for (let ms = 0; ms < 1000; ms += 5) {
    time.advance(0.005)
    flush()
  }

  // Each of the 8 steps moves the playhead; the 4 with hits light and then
  // go dark, which the playhead's draw covers for the lighting.
  t.is(heard() - before, 8 + 4)
  machine.dispose()
})

test('nothing reaches the screen once the machine is gone', (t) => {
  const { machine, flush, heard } = setup()
  machine.toggleMetronome()
  machine.dispose()
  flush()
  t.is(heard(), 0)
})

test('the screen still follows the beat, a moment after each change', async (t) => {
  const time = new FakeTime()
  const machine = new DrumMachine({
    output: new RecordingOutput(time.clock),
    bank: beat({ ...createBank(), tempo: 120 }),
    timers: time.timers,
    lookahead: 0.1,
    countIn: 0,
  })
  const app = render(
    <App
      machine={machine}
      outputName="test"
      outputKind="stream"
      initialView="steps"
    />
  )
  const beatRow = () =>
    app
      .lastFrame()!
      .split('\n')
      .find((line) => line.trimStart().startsWith('1 '))!
  await delay(20)
  t.false(beatRow().includes('▼'))
  machine.play()
  // The third step: 30 ms to start, then 125 ms a step.
  time.advance(0.03 + 0.125 * 2 + 0.01)
  t.is(machine.getState().step, 2)
  await delay(20)
  t.true(app.lastFrame()!.includes('playing'))
  const third = beatRow().indexOf('▼')
  t.true(third > 0)
  time.advance(0.125)
  await delay(20)
  t.is(beatRow().indexOf('▼'), third + 3)
  app.unmount()
  machine.dispose()
})
