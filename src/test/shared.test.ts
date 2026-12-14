import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { clickSounds } from '@gfargo/tsoundkit/click'
import {
  bankSaver,
  bankText,
  createBank,
  loadBank,
  saveBank,
  type Bank,
} from '../bank.js'
import { Calibration } from '../calibrate.js'
import { SYNTH_RATE } from '../drums/synth.js'
import { DrumMachine } from '../machine.js'
import { FakeTime, RecordingOutput } from './helpers.js'

test('the metronome and the latency check play the shared click', (t) => {
  const time = new FakeTime()
  const shared = clickSounds(SYNTH_RATE)
  const output = new RecordingOutput(time.clock)
  const machine = new DrumMachine({
    output,
    bank: createBank(),
    timers: time.timers,
    countIn: 0,
  })
  t.deepEqual(output.sounds.get('click-high'), shared.high)
  t.deepEqual(output.sounds.get('click-low'), shared.low)
  machine.dispose()

  const checked = new RecordingOutput(time.clock)
  // The latency check loads its clicks when made.
  const calibration = new Calibration({ output: checked, timers: time.timers })
  t.deepEqual(checked.sounds.get('click-high'), shared.high)
  t.deepEqual(checked.sounds.get('click-low'), shared.low)
  calibration.stop()
})

test('the bank is written in one step, with no temporary file left', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-test-'))
  const file = path.join(directory, 'nested', 'bank.json')
  const bank = { ...createBank(), tempo: 121 }
  saveBank(file, bank)
  t.is(fs.readFileSync(file, 'utf8'), bankText(bank))
  t.deepEqual(fs.readdirSync(path.dirname(file)), ['bank.json'])
  t.is(loadBank(file).bank.tempo, 121)
  fs.rmSync(directory, { recursive: true, force: true })
})

test('the bank saves a moment after a change, and on quit', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-test-'))
  const file = path.join(directory, 'bank.json')
  const time = new FakeTime()
  let bank: Bank = createBank()
  const saver = bankSaver({
    file,
    bank: () => bank,
    timers: time.timers,
  })
  bank = { ...bank, tempo: 110 }
  saver.change()
  time.advance(0.7)
  t.false(fs.existsSync(file))
  time.advance(0.2)
  // The timer's save is written in the background.
  await saver.settled()
  t.is(loadBank(file).bank.tempo, 110)
  // Quitting saves what came after the last save.
  bank = { ...bank, tempo: 111 }
  saver.change()
  saver.close()
  t.is(loadBank(file).bank.tempo, 111)
  t.is(saver.saves, 2)
  fs.rmSync(directory, { recursive: true, force: true })
})

test('a failed save is reported and tried again on quit', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-test-'))
  // A file where the bank's folder should be.
  const blocker = path.join(directory, 'tdrums')
  fs.writeFileSync(blocker, '')
  const errors: string[] = []
  const time = new FakeTime()
  const saver = bankSaver({
    file: path.join(blocker, 'bank.json'),
    bank: createBank,
    timers: time.timers,
    onError(error) {
      errors.push(error.message)
    },
  })
  saver.change()
  time.advance(1)
  await saver.settled()
  t.is(errors.length, 1)
  t.truthy(saver.problem)
  fs.rmSync(blocker)
  saver.close()
  t.is(saver.problem, undefined)
  t.true(fs.existsSync(path.join(blocker, 'bank.json')))
  fs.rmSync(directory, { recursive: true, force: true })
})
