import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import type { KeyPress } from '@gfargo/tsoundkit/keys'
import { encodeWav } from '@gfargo/tsoundkit/wav'
import { cellWidth } from '@gfargo/tsoundkit/text'
import { createBank, loadBank, parseBank, saveBank } from '../bank.js'
import { renderPattern } from '../export.js'
import { KITS } from '../drums/kits.js'
import {
  listWavs,
  loadPadSample,
  SAMPLE_CACHE_SIZE,
  sampleChoices,
  sampleProblemText,
  withPadSamples,
} from '../drums/pad-samples.js'
import { PADS } from '../drums/pads.js'
import {
  kitSounds,
  loadSampleDirectory,
  MAX_SAMPLE_SECONDS,
} from '../drums/sounds.js'
import { SYNTH_RATE } from '../drums/synth.js'
import { DrumMachine } from '../machine.js'
import App from '../ui/app.js'
import { Controls } from '../ui/controls.js'
import Sounds, { choiceStrip, parameterText, shortName } from '../ui/sounds.js'
import { FakeTime, RecordingOutput } from './helpers.js'

const KICK = PADS.findIndex((pad) => pad.id === 'kick')

const delay = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/**
A folder with a few short WAV files of different lengths, so each one can
be told apart by its length.
*/
const sampleFolder = (t: { teardown: (callback: () => void) => void }) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-samples-'))
  t.teardown(() => {
    fs.rmSync(directory, { recursive: true, force: true })
  })
  const write = (name: string, frames: number, rate = 22_050) => {
    const data = new Float32Array(frames).fill(0.5)
    fs.writeFileSync(path.join(directory, name), encodeWav(data, rate, 1))
    return path.join(directory, name)
  }

  return { directory, write }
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

const makeMachine = (bank = createBank()) => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock)
  const machine = new DrumMachine({ output, bank, timers: time.timers })
  return { time, output, machine }
}

test('the folder list is its WAV files, sorted, without hidden ones', (t) => {
  const { directory, write } = sampleFolder(t)
  write('snare.wav', 10)
  write('Kick 10.WAV', 10)
  write('kick 9.wav', 10)
  write('.hidden.wav', 10)
  fs.writeFileSync(path.join(directory, 'notes.txt'), 'hi')
  fs.mkdirSync(path.join(directory, 'folder.wav'))
  t.deepEqual(
    listWavs(directory).map((file) => path.basename(file)),
    ['kick 9.wav', 'Kick 10.WAV', 'snare.wav']
  )
  t.deepEqual(listWavs(path.join(directory, 'nowhere')), [])
})

test('the kit sound comes first, then a sample from elsewhere, then the folder', (t) => {
  t.deepEqual(sampleChoices(['/a/x.wav'], undefined), [undefined, '/a/x.wav'])
  t.deepEqual(sampleChoices(['/a/x.wav'], '/a/x.wav'), [undefined, '/a/x.wav'])
  t.deepEqual(sampleChoices(['/a/x.wav'], '/b/y.wav'), [
    undefined,
    '/b/y.wav',
    '/a/x.wav',
  ])
})

test('a pad sample is resampled to the synth rate, and bad files say why', (t) => {
  const { directory, write } = sampleFolder(t)
  const file = write('kick.wav', 2205)
  const sound = loadPadSample(file)
  t.is(sound.length, Math.round((2205 * SYNTH_RATE) / 22_050))
  // Unchanged files come from memory.
  t.is(loadPadSample(file), sound)
  t.throws(() => loadPadSample(path.join(directory, 'gone.wav')), {
    message: 'not found',
  })
  fs.writeFileSync(path.join(directory, 'text.wav'), 'not audio')
  t.throws(() => loadPadSample(path.join(directory, 'text.wav')))
  const long = write('song.wav', 8000 * (MAX_SAMPLE_SECONDS + 1), 8000)
  t.throws(() => loadPadSample(long), { message: /longer than/v })
})

/**
A WAV header and `bytes` of data, in an encoding tDrums can't decode.
*/
const adpcmWav = (rate: number, bytes: number) => {
  const file = Buffer.alloc(44 + bytes)
  file.write('RIFF', 0, 'latin1')
  file.writeUInt32LE(36 + bytes, 4)
  file.write('WAVEfmt ', 8, 'latin1')
  file.writeUInt32LE(16, 16)
  file.writeUInt16LE(2, 20)
  file.writeUInt16LE(1, 22)
  file.writeUInt32LE(rate, 24)
  file.writeUInt32LE(rate, 28)
  file.writeUInt16LE(1, 32)
  file.writeUInt16LE(8, 34)
  file.write('data', 36, 'latin1')
  file.writeUInt32LE(bytes, 40)
  return file
}

test('a WAV in an encoding tDrums cannot play says so, long or short', (t) => {
  const { directory } = sampleFolder(t)
  const long = path.join(directory, 'long.wav')
  fs.writeFileSync(long, adpcmWav(8000, 8000 * (MAX_SAMPLE_SECONDS + 1)))
  t.throws(() => loadPadSample(long), { message: /unsupported/v })
  const short = path.join(directory, 'short.wav')
  fs.writeFileSync(short, adpcmWav(8000, 8000))
  t.throws(() => loadPadSample(short), { message: /unsupported/v })
  // A stereo file is as long as its frames, not its samples: these hold
  // more than the limit's worth of samples, in less than its length.
  const seconds = MAX_SAMPLE_SECONDS / 2 + 2
  const stereo = path.join(directory, 'stereo.wav')
  fs.writeFileSync(
    stereo,
    encodeWav(new Float32Array(4000 * seconds * 2), 4000, 2)
  )
  t.is(loadPadSample(stereo).length, seconds * SYNTH_RATE)
  t.throws(() => loadPadSample(directory), { message: 'not a file' })
  // A file too big to read is turned down by its size alone.
  const huge = path.join(directory, 'huge.wav')
  fs.writeFileSync(huge, '')
  fs.truncateSync(huge, 64 * 1024 * 1024 + 1)
  t.throws(() => loadPadSample(huge), { message: 'too big for a pad' })
})

test('--samples turns down long files the same way, and keeps the rest', (t) => {
  const { directory, write } = sampleFolder(t)
  write('snare.wav', 2205)
  write('kick.wav', 8000 * (MAX_SAMPLE_SECONDS + 1), 8000)
  const loaded = loadSampleDirectory(directory, KITS[0])
  t.deepEqual(loaded.found, ['snare'])
  t.deepEqual(loaded.problems, [
    `kick.wav: longer than ${MAX_SAMPLE_SECONDS} seconds`,
  ])
  // The kick keeps the kit's sound; the snare is the file.
  t.is(loaded.set.sounds.kick, kitSounds(KITS[0]!).sounds.kick)
  t.is(loaded.set.sounds.snare.length, Math.round((2205 * SYNTH_RATE) / 22_050))
})

test('a file that cannot be used is passed over from memory until it changes', (t) => {
  const { directory, write } = sampleFolder(t)
  const file = path.join(directory, 'later.wav')
  const good = fs.readFileSync(write('good.wav', 100))
  fs.writeFileSync(file, Buffer.alloc(good.length, 1))
  const mtime = new Date(2026, 0, 1)
  fs.utimesSync(file, mtime, mtime)
  t.throws(() => loadPadSample(file))
  // Same size and time: the answer is remembered, the file isn't read again.
  fs.writeFileSync(file, good)
  fs.utimesSync(file, mtime, mtime)
  t.throws(() => loadPadSample(file))
  fs.utimesSync(file, mtime, new Date(2026, 0, 2))
  t.is(loadPadSample(file).length, Math.round((100 * SYNTH_RATE) / 22_050))
})

test('only the last few files stay in memory', (t) => {
  const { write } = sampleFolder(t)
  const first = write('first.wav', 100)
  const sound = loadPadSample(first)
  t.is(loadPadSample(first), sound)
  let last = ''
  for (let index = 0; index < SAMPLE_CACHE_SIZE; index++) {
    last = write(`other-${index}.wav`, 100 + index)
    loadPadSample(last)
  }

  t.is(loadPadSample(last), loadPadSample(last))
  t.not(loadPadSample(first), sound)
})

test('a sample on every pad stays in memory, so a set is read once', (t) => {
  const { write } = sampleFolder(t)
  const pads = { ...createBank().pads }
  for (const [index, pad] of PADS.entries()) {
    pads[pad.id] = { ...pads[pad.id], sample: write(`${index}.wav`, 100) }
  }

  const kit = kitSounds(KITS[0]!)
  const first = withPadSamples(kit, pads).set.sounds
  const again = withPadSamples(kit, pads).set.sounds
  for (const pad of PADS) {
    t.is(again[pad.id], first[pad.id], pad.name)
  }
})

test('the bank keeps a pad sample and reads it back', (t) => {
  const { directory, write } = sampleFolder(t)
  const file = write('kick.wav', 100)
  const bank = createBank()
  const withSample = {
    ...bank,
    pads: { ...bank.pads, kick: { ...bank.pads.kick, sample: file } },
  }
  const bankFile = path.join(directory, 'bank.json')
  saveBank(bankFile, withSample)
  t.is(loadBank(bankFile).bank.pads.kick.sample, file)
  t.is(loadBank(bankFile).bank.pads.snare.sample, undefined)
  // Anything but a file name is dropped.
  t.is(
    parseBank({ pads: { kick: { level: 1, sample: 4 } } }).pads.kick.sample,
    undefined
  )
  t.is(
    parseBank({ pads: { kick: { level: 1, sample: '' } } }).pads.kick.sample,
    undefined
  )
})

test('a pad plays its sample, keeps it through other changes, and undo brings the kit back', (t) => {
  const { write } = sampleFolder(t)
  const file = write('kick.wav', 441, 44_100)
  const { machine, output } = makeMachine()
  const kitKick = output.sounds.get('kick')!
  t.true(machine.setPadSample(KICK, file))
  t.is(machine.bank.pads.kick.sample, file)
  t.is(output.sounds.get('kick')!.length, 441)
  t.is(machine.getState().message, 'Kick: kick.wav')
  // The other settings leave the sample where it is.
  machine.setPad(KICK, { decay: 0.5 })
  t.is(machine.bank.pads.kick.sample, file)
  t.true(output.sounds.get('kick')!.length < 441)
  t.is(machine.soundSet.sounds.kick.length, 441)
  machine.setPadSample(KICK, undefined)
  t.is(machine.bank.pads.kick.sample, undefined)
  t.is(machine.getState().message, "Kick: the kit's own sound")
  machine.undo()
  t.is(machine.bank.pads.kick.sample, file)
  machine.undo()
  machine.undo()
  t.is(machine.bank.pads.kick.sample, undefined)
  t.deepEqual(output.sounds.get('kick'), kitKick)
  // Switching kits leaves a sample on its pad.
  machine.redo()
  machine.cycleKit(1)
  t.is(machine.soundSet.sounds.kick.length, 441)
})

test('a file that cannot be used leaves the pad as it was', (t) => {
  const { directory } = sampleFolder(t)
  const bad = path.join(directory, 'bad.wav')
  fs.writeFileSync(bad, 'nope')
  const { machine } = makeMachine()
  t.false(machine.setPadSample(KICK, bad))
  t.is(machine.bank.pads.kick.sample, undefined)
  t.false(machine.getState().canUndo)
  t.regex(machine.getState().message ?? '', /^Can't use bad\.wav/v)
})

test('a missing sample at start falls back to the kit sound and says so', (t) => {
  const { directory, write } = sampleFolder(t)
  const gone = path.join(directory, 'gone.wav')
  const bank = createBank()
  const { machine, output } = makeMachine({
    ...bank,
    pads: { ...bank.pads, kick: { ...bank.pads.kick, sample: gone } },
  })
  t.true(machine.getState().missingSamples.has('kick'))
  t.is(
    machine.sampleNotice,
    "Using the kit's sound for Kick (gone.wav: not found)"
  )
  t.true(output.sounds.get('kick')!.length > 1000)
  // The path stays, so the file is found again once it's back.
  t.is(machine.bank.pads.kick.sample, gone)
  write('gone.wav', 441, 44_100)
  t.true(machine.setPadSample(KICK, gone))
  t.false(machine.getState().missingSamples.has('kick'))
  t.is(output.sounds.get('kick')!.length, 441)
})

test('exports use the pads samples', (t) => {
  const { write } = sampleFolder(t)
  const file = write('kick.wav', 441, 44_100)
  const bank = createBank()
  const withSample = {
    ...bank,
    pads: { ...bank.pads, kick: { ...bank.pads.kick, sample: file } },
  }
  const kit = kitSounds(KITS[0]!)
  const { set, problems } = withPadSamples(kit, withSample.pads)
  t.deepEqual(problems, [])
  t.is(set.sounds.kick.length, 441)
  t.is(set.sounds.snare, kit.sounds.snare)
  t.notDeepEqual(
    renderPattern(withSample, set, 0),
    renderPattern(withSample, kit, 0)
  )
  const missing = withPadSamples(kit, {
    ...withSample.pads,
    snare: { ...withSample.pads.snare, sample: '/nowhere/snare.wav' },
  })
  t.is(missing.set.sounds.snare, kit.sounds.snare)
  t.is(
    sampleProblemText(missing.problems),
    "Using the kit's sound for Snare (snare.wav: not found)"
  )
})

test(', and . step a pad through the folder and back to the kit', (t) => {
  const { directory, write } = sampleFolder(t)
  const a = write('a.wav', 100)
  const b = write('b.wav', 200)
  fs.writeFileSync(path.join(directory, 'b2-broken.wav'), 'nope')
  const c = write('c.wav', 300)
  const { machine, output } = makeMachine()
  const controls = new Controls({
    machine,
    initialView: 'sounds',
    sampleFolder: directory,
  })
  for (let index = 0; index < 4; index++) {
    controls.handle(named('right'))
  }

  t.is(controls.getState().parameter, 'sample')
  t.is(controls.getState().samples.length, 4)
  controls.handle(press('.'))
  t.is(machine.bank.pads.kick.sample, a)
  // Each pick is heard.
  t.is(output.ids().at(-1), 'kick')
  controls.handle(press('.'))
  t.is(machine.bank.pads.kick.sample, b)
  // The broken file is passed over.
  controls.handle(press('.'))
  t.is(machine.bank.pads.kick.sample, c)
  controls.handle(press('.'))
  t.is(machine.bank.pads.kick.sample, c)
  controls.handle(press(',', { shift: true }))
  t.is(machine.bank.pads.kick.sample, undefined)
  controls.handle(press('.', { shift: true }))
  t.is(machine.bank.pads.kick.sample, c)
  // Other pads keep their own sound.
  controls.handle(named('down'))
  controls.handle(press(','))
  t.is(machine.bank.pads.snare.sample, undefined)
  t.is(machine.bank.pads.kick.sample, c)
  // Round to the first setting again.
  controls.handle(named('right'))
  t.is(controls.getState().parameter, 'level')
})

test('a file the picker passes over is marked, and the message says why', (t) => {
  const { directory, write } = sampleFolder(t)
  write('a.wav', 100)
  const broken = path.join(directory, 'broken.wav')
  fs.writeFileSync(broken, 'nope')
  const c = write('c.wav', 300)
  fs.writeFileSync(path.join(directory, 'zz.wav'), 'nope')
  const { machine } = makeMachine()
  const controls = new Controls({
    machine,
    initialView: 'sounds',
    sampleFolder: directory,
  })
  for (let index = 0; index < 4; index++) {
    controls.handle(named('right'))
  }

  controls.handle(press('.'))
  t.false(controls.getState().unusable.has(broken))
  controls.handle(press('.'))
  t.is(machine.bank.pads.kick.sample, c)
  t.true(controls.getState().unusable.has(broken))
  t.is(
    machine.getState().message,
    'Kick: c.wav (skipped broken.wav: not a WAV file)'
  )
  // Nothing usable further on: the pad stays, and the reason shows.
  controls.handle(press('.'))
  t.is(machine.bank.pads.kick.sample, c)
  t.is(machine.getState().message, "Can't use zz.wav: not a WAV file")
  // Once fixed, it's picked and no longer marked.
  fs.copyFileSync(c, broken)
  controls.handle(press(','))
  t.is(machine.bank.pads.kick.sample, broken)
  t.false(controls.getState().unusable.has(broken))
  t.deepEqual(
    choiceStrip(
      [undefined, '/x/a.wav', '/x/b.wav'],
      '/x/a.wav',
      60,
      new Set(['/x/b.wav'])
    ).map((item) => item.text),
    ['kit', 'a.wav', '✗ b.wav']
  )
})

test('the strip in the app marks the file passed over', async (t) => {
  const { directory, write } = sampleFolder(t)
  write('a.wav', 100)
  fs.writeFileSync(path.join(directory, 'broken.wav'), 'nope')
  write('c.wav', 300)
  const { machine } = makeMachine()
  const app = render(
    <App
      machine={machine}
      outputName="test"
      outputKind="silent"
      initialView="sounds"
      sampleFolder={directory}
    />
  )
  await delay(20)
  for (let index = 0; index < 4; index++) {
    app.stdin.write('\u{1B}[C')
    // eslint-disable-next-line no-await-in-loop
    await delay(10)
  }

  app.stdin.write('..')
  await delay(30)
  const frame = app.lastFrame() ?? ''
  t.true(frame.includes('kit  a.wav  ✗ broken.wav   c.wav'))
  t.true(frame.includes('skipped broken.wav: not a WAV file'))
  app.unmount()
})

test('the sample column shows file names, and missing ones', (t) => {
  const pad = { level: 1, pan: 0, tune: 0, decay: 1, mute: false }
  t.is(parameterText('sample', pad), 'kit')
  t.is(parameterText('sample', { ...pad, sample: '/x/kick.wav' }), 'kick.wav')
  t.is(
    parameterText('sample', { ...pad, sample: '/x/kick.wav' }, true),
    '✗ kick.wav'
  )
  t.is(shortName('/x/a-very-long-sample-name.wav'), 'a-very-long-s…')
  // Wide characters take two cells each: the name is cut to 14 cells.
  const wide = shortName('/x/ドラムのサンプルです.wav')
  t.true(cellWidth(wide) <= 14, wide)
  t.true(wide.endsWith('…'), wide)
})

test('the strip shows the files round the choice, with marks for the rest', (t) => {
  const files = Array.from({ length: 30 }, (_, index) => `/x/s${index}.wav`)
  const choices = [undefined, ...files]
  const start = choiceStrip(choices, undefined, 40)
  t.deepEqual(start[0], { text: 'kit', current: true })
  t.is(start.at(-1)!.text, '…')
  const middle = choiceStrip(choices, '/x/s15.wav', 40)
  t.is(middle[0]!.text, '…')
  t.is(middle.at(-1)!.text, '…')
  t.true(middle.some((item) => item.current && item.text === 's15.wav'))
  const width = middle
    .map((item) => item.text.length + (item.current ? 2 : 0))
    .reduce((total, length) => total + length + 2, -2)
  t.true(width <= 40)
})

test('the sounds screen shows the sample column and the folder', (t) => {
  const bank = createBank()
  const settings = {
    ...bank.pads,
    kick: { ...bank.pads.kick, sample: '/x/b.wav' },
  }
  const props = {
    settings,
    selected: KICK,
    active: new Set<number>(),
    choices: [undefined, '/x/a.wav', '/x/b.wav', '/x/c.wav'],
  }
  const wide = render(<Sounds {...props} parameter="sample" width={98} />)
  const frame = wide.lastFrame() ?? ''
  t.true(frame.includes('sample'))
  t.true(frame.includes('decay'))
  t.true(frame.includes(', . pick: kit  a.wav   b.wav   c.wav'))
  wide.unmount()
  // At 80 columns the numbers fit, and the sample shows on its own.
  const narrow = render(
    <Sounds {...props} noSampleColumn parameter="level" width={78} />
  )
  t.false(narrow.lastFrame()?.includes('sample'))
  narrow.rerender(
    <Sounds {...props} noSampleColumn parameter="sample" width={78} />
  )
  t.true(narrow.lastFrame()?.includes('sample'))
  t.false(narrow.lastFrame()?.includes('decay'))
  narrow.unmount()
  const none = render(
    <Sounds {...props} parameter="sample" choices={[undefined]} width={98} />
  )
  t.true(none.lastFrame()?.includes('No WAV files in this folder'))
  none.unmount()
  const missing = render(
    <Sounds
      {...props}
      parameter="sample"
      missing={new Set(['kick' as const])}
      width={98}
    />
  )
  t.true(
    missing.lastFrame()?.includes("Can't find /x/b.wav; , . picks another.")
  )
  missing.unmount()
})

test('picking a sample in the app shows it in the table', async (t) => {
  const { directory, write } = sampleFolder(t)
  write('boom.wav', 100)
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock)
  const machine = new DrumMachine({
    output,
    bank: createBank(),
    timers: time.timers,
  })
  const app = render(
    <App
      machine={machine}
      outputName="test"
      outputKind="silent"
      initialView="sounds"
      sampleFolder={directory}
    />
  )
  await delay(20)
  for (let index = 0; index < 4; index++) {
    app.stdin.write('\u{1B}[C')
    // eslint-disable-next-line no-await-in-loop
    await delay(10)
  }

  app.stdin.write('.')
  await delay(30)
  const frame = app.lastFrame() ?? ''
  t.regex(frame, /Kick .+ boom\.wav/v)
  t.true(frame.includes('Kick: boom.wav'))
  app.unmount()
})
