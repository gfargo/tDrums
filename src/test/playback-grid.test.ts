import test from 'ava'
import { FakeTime } from '@gfargo/tsoundkit/testing'
import { createBank, parseBank, type Bank } from '../bank.js'
import { PADS } from '../drums/pads.js'
import { chainToMidi, repeatPattern } from '../export.js'
import { DrumMachine } from '../machine.js'
import {
  parsePattern,
  patternFromText,
  setLength,
} from '../sequencer/pattern.js'
import { RecordingOutput } from './helpers.js'
import { readMidi } from './midi-reader.js'

const KICK = PADS.findIndex((pad) => pad.id === 'kick')

/**
120 BPM, so a sixteenth step is 125 ms and a bar of 16 is 2 s.
*/
const setup = (pattern: ReturnType<typeof patternFromText>, swing = 50) => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock, 0)
  const base = createBank()
  const bank: Bank = {
    ...base,
    tempo: 120,
    swing,
    current: 0,
    patterns: base.patterns.with(0, pattern),
  }
  const machine = new DrumMachine({
    output,
    bank,
    timers: time.timers,
    lookahead: 0.1,
    countIn: 0,
  })
  return { time, output, machine }
}

/**
When each kick sounds, from the first.
*/
const kickTimes = (output: RecordingOutput): number[] => {
  const kicks = output.played.filter((hit) => hit.id === 'kick')
  return kicks.map((hit) => hit.time - kicks[0]!.time)
}

const near = (value: number, target: number) => Math.abs(value - target) < 1e-6

test('shortening the pattern while it plays keeps its place in the bar', (t) => {
  const { time, output, machine } = setup(
    patternFromText(PADS.length, { [KICK]: 'x' }, 32)
  )
  machine.play()
  // Steps up to 27 of 32 have gone out; step 28 is next.
  time.advance(3.3)
  machine.cycleLength(-1)
  t.is(machine.currentPattern.length, 24)
  time.advance(4)
  machine.stop()
  // It goes on from step 4 of 24 rather than starting over, so its next
  // start falls on a bar line: 20 steps on from step 28, 6 s in.
  const [, next] = kickTimes(output)
  t.true(near(next!, 6), `next kick at ${next}`)
})

test('the pattern keeps to the grid after the steps of a stall are skipped', (t) => {
  const { time, output, machine } = setup(
    patternFromText(PADS.length, { [KICK]: 'x' }, 8)
  )
  machine.play()
  time.advance(0.5)
  // The process is suspended for a while, then comes back.
  time.stall(10.5)
  // Stopped just after a kick, which a stop no longer cuts.
  time.advance(3.1)
  machine.stop()
  const kicks = kickTimes(output)
  t.true(kicks.length > 3)
  // An 8-step pattern starts every second, before and after the stall.
  for (const at of kicks) {
    t.true(near(at, Math.round(at)), `kick at ${at}`)
  }
})

test('a pattern of odd length starts each time round on the beat, swing or not', (t) => {
  const { time, output, machine } = setup(
    patternFromText(PADS.length, { [KICK]: 'x' }, 15),
    75
  )
  machine.play()
  time.advance(6)
  machine.stop()
  const kicks = kickTimes(output)
  t.true(kicks.length >= 3)
  for (const [loop, at] of kicks.entries()) {
    t.true(near(at, loop * 15 * 0.125), `kick ${loop} at ${at}`)
  }
})

test('an export of an odd-length pattern swings the same steps as playback', (t) => {
  const base = createBank()
  const bank: Bank = {
    ...base,
    swing: 75,
    patterns: base.patterns.with(
      0,
      patternFromText(PADS.length, { [KICK]: 'x' }, 3)
    ),
  }
  const midi = readMidi(chainToMidi(bank, repeatPattern(0, 3)))
  // Three steps of 24 ticks each time round; step 0 is never late.
  t.deepEqual(
    midi.notes.map((note) => note.tick),
    [0, 72, 144]
  )
})

test('a saved pattern length must be a whole number of steps', (t) => {
  t.is(parsePattern({ length: 0.5 }, 2).length, 16)
  t.is(parsePattern({ length: 12.5 }, 2).length, 16)
  t.is(parsePattern({ length: '8' }, 2).length, 16)
  t.is(parsePattern({ length: 0 }, 2).length, 16)
  t.is(parsePattern({ length: 7 }, 2).length, 7)
  t.is(parsePattern({ length: 999 }, 2).length, 64)
  const bank = parseBank({ patterns: [{ length: 0.5, tracks: [] }] })
  t.is(bank.patterns[0]!.length, 16)
  t.is(setLength(bank.patterns[0]!, 0.4).length, 1)
})
