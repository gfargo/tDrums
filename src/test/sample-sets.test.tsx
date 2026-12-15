import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import type { KeyPress } from '@gfargo/tsoundkit/keys'
import { saveSliceSet, type SliceKind } from '@gfargo/tsoundkit/slices'
import { createBank, loadBank, saveBank } from '../bank.js'
import { PADS } from '../drums/pads.js'
import {
  findSliceSet,
  NO_SETS_TEXT,
  padRange,
  padsWithSet,
  PREVIEW_SECONDS,
  previewClip,
  setLoadedText,
  sliceSetFiles,
  sliceSets,
} from '../drums/slice-sets.js'
import { loadPadSample } from '../drums/pad-samples.js'
import { MAX_SAMPLE_SECONDS } from '../drums/sounds.js'
import { SYNTH_RATE } from '../drums/synth.js'
import { DrumMachine } from '../machine.js'
import App from '../ui/app.js'
import { Controls } from '../ui/controls.js'
import { HELP_SECTIONS } from '../ui/help.js'
import { padKeysProblem } from '../ui/keys.js'
import SampleSets, { setLines, setsNote, setWindow } from '../ui/sample-sets.js'
import { FakeTime, RecordingOutput } from './helpers.js'

const bin = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'bin.js'
)

const RATE = 22_050

const delay = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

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

type Teardown = { teardown: (callback: () => void) => void }

/**
A slices folder, and a way to save sets in it the way tSampler does. Slice
`n` (from 0) is 100 × (n + 1) frames long, so each can be told apart by its
length on a pad.
*/
const slicesFolder = (t: Teardown) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-slices-'))
  t.teardown(() => {
    fs.rmSync(directory, { recursive: true, force: true })
  })
  let saved = 0
  const save = (name: string, slices: number, kind?: SliceKind) => {
    const markers: number[] = []
    let end = 0
    for (let index = 0; index < slices; index++) {
      end += 100 * (index + 1)
      markers.push(end)
    }

    const data = new Float32Array(end).fill(0.5)
    const set = saveSliceSet(
      name,
      { data, sampleRate: RATE, trim: { start: 0, end }, markers },
      { directory, kind, fadeIn: 0, fadeOut: 0 }
    )
    // Newest first is by the time slices.json was written: make it plain.
    const when = new Date(2026, 0, 1, 0, 0, saved++)
    fs.utimesSync(path.join(set.folder, 'slices.json'), when, when)
    return set
  }

  return { directory, save }
}

/**
How long slice `index` (from 0) of a saved set is at tDrums's rate.
*/
const sliceLength = (index: number) =>
  Math.round((100 * (index + 1) * SYNTH_RATE) / RATE)

const makeMachine = (bank = createBank()) => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock)
  const machine = new DrumMachine({
    output,
    bank,
    timers: time.timers,
    countIn: 0,
  })
  return { time, output, machine }
}

test('sets of hits are listed before instruments, each newest first', (t) => {
  const { directory, save } = slicesFolder(t)
  t.deepEqual(sliceSets(directory), [])
  t.deepEqual(sliceSets(path.join(directory, 'nowhere')), [])
  save('old-loop', 4)
  save('hum', 3, 'instrument')
  save('new-loop', 8, 'hits')
  fs.mkdirSync(path.join(directory, 'not-a-set'))
  const sets = sliceSets(directory)
  t.deepEqual(
    sets.map((set) => [set.name, set.slices, set.kind]),
    [
      ['new-loop', 8, 'hits'],
      ['old-loop', 4, 'hits'],
      ['hum', 3, 'instrument'],
    ]
  )
})

test('a set is found by its folder name, in any case, or as tSampler names it', (t) => {
  const { directory, save } = slicesFolder(t)
  save('drum-loop', 2)
  save('Drum-Loop', 2)
  const sets = sliceSets(directory)
  t.is(findSliceSet('drum-loop', sets)?.name, 'drum-loop')
  // The second save of the same name went in drum-loop-2.
  t.is(findSliceSet('drum-loop-2', sets)?.name, 'drum-loop-2')
  t.is(findSliceSet('DRUM-LOOP-2', sets)?.name, 'drum-loop-2')
  t.is(findSliceSet('Drum Loop', sets)?.name, 'drum-loop')
  t.is(findSliceSet('snare', sets), undefined)
})

test("a set's slice files are its own, in order", (t) => {
  const { directory, save } = slicesFolder(t)
  const { folder } = save('loop', 3)
  t.deepEqual(sliceSetFiles(folder), [
    path.join(folder, '01.wav'),
    path.join(folder, '02.wav'),
    path.join(folder, '03.wav'),
  ])
  t.throws(() => sliceSetFiles(path.join(directory, 'gone')), {
    message: 'not a slice set',
  })
})

test('the pads a set fills are named first to last', (t) => {
  t.is(padRange(0), 'no pads')
  t.is(padRange(1), 'Kick')
  t.is(padRange(8), `Kick to ${PADS[7]!.name}`)
  t.is(padRange(40), `Kick to ${PADS.at(-1)!.name}`)
})

test('slices go on the pads in order, and pads past the last keep their sound', (t) => {
  const bank = createBank()
  const pads = {
    ...bank.pads,
    crash: { ...bank.pads.crash, sample: '/elsewhere/crash.wav' },
  }
  const files = ['/s/01.wav', '/s/02.wav', '/s/03.wav']
  const result = padsWithSet(pads, files, () => undefined)
  t.deepEqual(result.loaded, ['kick', 'snare', 'clap'])
  t.is(result.pads.kick.sample, '/s/01.wav')
  t.is(result.pads.snare.sample, '/s/02.wav')
  t.is(result.pads.clap.sample, '/s/03.wav')
  t.is(result.pads.rim.sample, undefined)
  t.is(result.pads.crash.sample, '/elsewhere/crash.wav')
  // The other settings stay.
  t.is(result.pads.kick.level, pads.kick.level)
  t.deepEqual(result.problems, [])
  t.is(result.leftOver, 0)
  // The settings given aren't changed.
  t.is(pads.kick.sample, undefined)
})

test('a slice that cannot be used leaves its pad alone, and extra slices are left out', (t) => {
  const files = Array.from(
    { length: PADS.length + 3 },
    (_, index) => `/s/${index + 1}.wav`
  )
  const result = padsWithSet(createBank().pads, files, (file) => {
    if (file === '/s/2.wav') {
      throw new Error('longer than 20 seconds')
    }
  })
  t.is(result.loaded.length, PADS.length - 1)
  t.is(result.pads.snare.sample, undefined)
  t.is(result.pads[PADS.at(-1)!.id].sample, `/s/${PADS.length}.wav`)
  t.deepEqual(result.problems, [
    { pad: 'snare', file: '/s/2.wav', reason: 'longer than 20 seconds' },
  ])
  t.is(result.leftOver, 3)
  t.is(
    setLoadedText('loop', result),
    'Loaded loop onto 11 pads (3 slices past the last pad left out; skipped 2.wav: longer than 20 seconds)'
  )
})

test('the message says how many pads took a slice, and what was skipped', (t) => {
  const problem = { pad: 'kick' as const, file: '/s/01.wav', reason: 'x' }
  t.is(
    setLoadedText('drum-loop', { loaded: ['kick'], problems: [], leftOver: 0 }),
    'Loaded drum-loop onto 1 pad'
  )
  t.is(
    setLoadedText('drum-loop', {
      loaded: ['snare'],
      problems: [problem, { ...problem, pad: 'clap' }],
      leftOver: 1,
    }),
    "Loaded drum-loop onto 1 pad (1 slice past the last pad left out; skipped 2 slices that can't be used)"
  )
  t.is(
    setLoadedText('drum-loop', {
      loaded: [],
      problems: [problem],
      leftOver: 0,
    }),
    "Couldn't load drum-loop: no slice could be used (skipped 01.wav: x)"
  )
})

test('loading a set plays each slice on its pad, and one undo takes it all back', (t) => {
  const { save } = slicesFolder(t)
  const { folder } = save('drum-loop', 8)
  const { machine, output } = makeMachine()
  const kitSounds = PADS.map((pad) => output.sounds.get(pad.id))
  machine.setPad(0, { level: 0.5 })
  t.is(machine.loadSliceSet('drum-loop', sliceSetFiles(folder)), 8)
  t.is(machine.getState().message, 'Loaded drum-loop onto 8 pads')
  for (const [track, pad] of PADS.entries()) {
    if (track < 8) {
      t.is(
        machine.bank.pads[pad.id].sample,
        path.join(folder, `0${track + 1}.wav`)
      )
      t.is(output.sounds.get(pad.id)!.length, sliceLength(track), pad.name)
      t.is(machine.soundSet.sounds[pad.id].length, sliceLength(track))
    } else {
      t.is(machine.bank.pads[pad.id].sample, undefined)
      t.is(output.sounds.get(pad.id), kitSounds[track], pad.name)
    }
  }

  machine.undo()
  for (const [track, pad] of PADS.entries()) {
    t.is(machine.bank.pads[pad.id].sample, undefined)
    t.deepEqual(output.sounds.get(pad.id), kitSounds[track], pad.name)
  }

  // Only the set came off: the level set before it stays.
  t.is(machine.bank.pads.kick.level, 0.5)
  machine.redo()
  t.is(machine.bank.pads.snare.sample, path.join(folder, '02.wav'))
  t.is(output.sounds.get('snare')!.length, sliceLength(1))
})

test('loading the same set again is not another undo step', (t) => {
  const { save } = slicesFolder(t)
  const { folder } = save('drum-loop', 2)
  const { machine } = makeMachine()
  machine.loadSliceSet('drum-loop', sliceSetFiles(folder))
  machine.loadSliceSet('drum-loop', sliceSetFiles(folder))
  t.is(machine.getState().message, 'Loaded drum-loop onto 2 pads')
  machine.undo()
  t.is(machine.bank.pads.kick.sample, undefined)
  t.false(machine.getState().canUndo)
})

test('loading a set cut again in place plays its new slices', (t) => {
  const { directory, save } = slicesFolder(t)
  const { folder } = save('drum-loop', 2)
  const { machine, output } = makeMachine()
  machine.loadSliceSet('drum-loop', sliceSetFiles(folder))
  t.is(output.sounds.get('kick')!.length, sliceLength(0))
  // The set saved over with longer slices: the same files, new sounds.
  const data = new Float32Array(1000).fill(0.5)
  const again = saveSliceSet(
    'drum-loop',
    { data, sampleRate: RATE, trim: { start: 0, end: 1000 }, markers: [500] },
    { directory, replace: true, fadeIn: 0, fadeOut: 0 }
  )
  t.is(again.folder, folder)
  machine.loadSliceSet('drum-loop', sliceSetFiles(folder))
  const length = Math.round((500 * SYNTH_RATE) / RATE)
  t.is(output.sounds.get('kick')!.length, length)
  t.is(output.sounds.get('snare')!.length, length)
  t.is(machine.soundSet.sounds.kick.length, length)
  t.is(machine.getState().message, 'Loaded drum-loop onto 2 pads')
})

test('a long slice keeps its pad as it was, and the message says why', (t) => {
  const { save } = slicesFolder(t)
  const { folder } = save('loop', 3)
  // Slice 2 replaced by one too long for a pad.
  const long = new Float32Array(8000 * (MAX_SAMPLE_SECONDS + 1))
  saveSliceSet(
    'long',
    {
      data: long,
      sampleRate: 8000,
      trim: { start: 0, end: long.length },
      markers: [],
    },
    { directory: path.dirname(folder) }
  )
  fs.copyFileSync(
    path.join(path.dirname(folder), 'long', '01.wav'),
    path.join(folder, '02.wav')
  )
  const { machine } = makeMachine()
  t.is(machine.loadSliceSet('loop', sliceSetFiles(folder)), 2)
  t.is(machine.bank.pads.snare.sample, undefined)
  t.is(machine.bank.pads.clap.sample, path.join(folder, '03.wav'))
  t.is(
    machine.getState().message,
    `Loaded loop onto 2 pads (skipped 02.wav: longer than ${MAX_SAMPLE_SECONDS} seconds)`
  )
})

test('a loaded set is saved with the bank and comes back with it', (t) => {
  const { directory, save } = slicesFolder(t)
  const { folder } = save('drum-loop', 3)
  const { machine } = makeMachine()
  machine.loadSliceSet('drum-loop', sliceSetFiles(folder))
  const bankFile = path.join(directory, 'bank.json')
  saveBank(bankFile, machine.bank)
  const { bank } = loadBank(bankFile)
  t.is(bank.pads.clap.sample, path.join(folder, '03.wav'))
  const again = makeMachine(bank)
  t.is(again.output.sounds.get('clap')!.length, sliceLength(2))
  t.deepEqual(again.machine.getState().missingSamples, new Set())
})

const controlsFor = (
  directory: string,
  view: 'pads' | 'sounds' = 'pads',
  later?: (callback: () => void) => void
) => {
  const made = makeMachine()
  const controls = new Controls({
    machine: made.machine,
    initialView: view,
    slicesFolder: directory,
    later,
  })
  return { ...made, controls }
}

/**
Controls whose previews wait until `run`, as they would for the next tick.
*/
const deferredControls = (directory: string) => {
  const waiting: Array<() => void> = []
  const made = controlsFor(directory, 'pads', (callback) => {
    waiting.push(callback)
  })
  const run = () => {
    for (const callback of waiting.splice(0)) {
      callback()
    }
  }

  const previews = () =>
    made.output.played.filter((hit) => hit.id === 'set-preview')
  return { ...made, run, previews }
}

test('` opens the list of sets on the Sounds screen, and Enter loads the one picked', (t) => {
  const { directory, save } = slicesFolder(t)
  save('older', 2)
  const newer = save('newer', 4)
  const { machine, controls } = controlsFor(directory)
  controls.handle(press('`'))
  const state = controls.getState()
  t.is(state.view, 'sounds')
  t.deepEqual(
    state.sets?.map((set) => set.name),
    ['newer', 'older']
  )
  t.is(state.setIndex, 0)
  controls.handle(named('down'))
  controls.handle(named('down'))
  t.is(controls.getState().setIndex, 1)
  controls.handle(named('up'))
  controls.handle(named('up'))
  t.is(controls.getState().setIndex, 0)
  controls.handle(named('return'))
  t.is(controls.getState().sets, undefined)
  // The sample column is picked, so the pads' new samples show.
  t.is(controls.getState().parameter, 'sample')
  t.is(machine.bank.pads.rim.sample, path.join(newer.folder, '04.wav'))
  t.is(machine.getState().message, 'Loaded newer onto 4 pads')
  // Enter didn't arm recording while the list was open.
  t.false(machine.getState().recording)
  controls.handle(press('u'))
  t.is(machine.bank.pads.kick.sample, undefined)
})

test('Esc or ` closes the list without loading anything', (t) => {
  const { directory, save } = slicesFolder(t)
  save('loop', 2)
  const { machine, controls } = controlsFor(directory, 'sounds')
  controls.handle(press('`'))
  controls.handle(named('escape'))
  t.is(controls.getState().sets, undefined)
  controls.handle(press('`', { shift: true }))
  t.not(controls.getState().sets, undefined)
  controls.handle(press('`'))
  t.is(controls.getState().sets, undefined)
  t.is(machine.bank.pads.kick.sample, undefined)
  t.false(machine.getState().canUndo)
})

test('while the list is open, other keys wait, but the pads and Space still play', (t) => {
  const { directory, save } = slicesFolder(t)
  save('loop', 2)
  const { machine, controls, output } = controlsFor(directory)
  controls.handle(press('`'))
  const pattern = structuredClone(machine.currentPattern)
  controls.handle(press('\\'))
  controls.handle(named('tab'))
  controls.handle(press('.'))
  controls.handle(press('2'))
  t.deepEqual(machine.currentPattern, pattern)
  t.is(machine.bank.current, 0)
  t.is(controls.getState().view, 'sounds')
  t.not(controls.getState().sets, undefined)
  const before = output.played.length
  controls.handle(press('z'))
  t.true(output.played.length > before)
  controls.handle(named('space'))
  t.true(machine.getState().playing)
})

test('with no sets saved, the list says how to make one and Enter does nothing', async (t) => {
  const { directory } = slicesFolder(t)
  const { machine, controls } = controlsFor(directory)
  controls.handle(press('`'))
  t.deepEqual(controls.getState().sets, [])
  controls.handle(named('return'))
  t.deepEqual(controls.getState().sets, [])
  t.false(machine.getState().canUndo)
  const app = render(
    <SampleSets sets={[]} selected={0} width={78} height={20} />
  )
  await delay(10)
  t.true((app.lastFrame() ?? '').includes('tSampler'))
  app.unmount()
  t.true(NO_SETS_TEXT.includes('tSampler'))
})

test('a set that has gone since the list opened says so and drops out', (t) => {
  const { directory, save } = slicesFolder(t)
  save('loop', 2)
  const gone = save('gone', 2)
  const { machine, controls } = controlsFor(directory)
  controls.handle(press('`'))
  t.is(controls.getState().sets?.[0]?.name, 'gone')
  fs.rmSync(gone.folder, { recursive: true })
  controls.handle(named('return'))
  t.is(machine.getState().message, "Can't load gone: not a slice set")
  t.deepEqual(
    controls.getState().sets?.map((set) => set.name),
    ['loop']
  )
  t.is(machine.bank.pads.kick.sample, undefined)
})

test('each set shows its slices, its kind and the pads it fills, as room allows', (t) => {
  const sets = [
    {
      name: 'drum-loop',
      folder: '/s/drum-loop',
      slices: 8,
      kind: 'hits' as const,
      modified: new Date(),
    },
    {
      name: 'a-very-long-name-for-a-hum-set',
      folder: '/s/hum',
      slices: 1,
      kind: 'instrument' as const,
      modified: new Date(),
    },
  ]
  const wide = setLines(sets, 90)
  t.regex(wide[0]!, /^drum-loop +8 slices {2}hits {8}Kick to Mid tom$/v)
  t.regex(
    wide[1]!,
    /^a-very-long-name-for-a-… {2}1 slice {3}instrument {2}Kick$/v
  )
  const narrow = setLines(sets, 42)
  for (const line of narrow) {
    t.true(line.length <= 40, line)
  }

  t.true(narrow[0]!.includes('8 slices'))
})

test('the list keeps the picked set in sight', (t) => {
  t.deepEqual(setWindow(3, 2, 10), { start: 0, end: 3 })
  t.deepEqual(setWindow(30, 0, 10), { start: 0, end: 10 })
  t.deepEqual(setWindow(30, 15, 10), { start: 10, end: 20 })
  t.deepEqual(setWindow(30, 29, 10), { start: 20, end: 30 })
})

test('moving to a set plays its first slice once; opening the list plays nothing', async (t) => {
  const { directory, save } = slicesFolder(t)
  const older = save('older', 3)
  save('newer', 2)
  const { controls, output, run, previews } = deferredControls(directory)
  controls.handle(press('`'))
  run()
  t.deepEqual(previews(), [])
  // Up at the top doesn't move, so nothing plays.
  controls.handle(named('up'))
  run()
  t.deepEqual(previews(), [])
  controls.handle(named('down'))
  // Read after the key, not while it's handled.
  t.deepEqual(previews(), [])
  run()
  t.is(previews().length, 1)
  t.like(previews()[0]!.options, { gain: 0.7, chokeGroup: 'set-preview' })
  const sound = output.sounds.get('set-preview')!
  t.is(sound.length, sliceLength(0))
  t.is(sound, loadPadSample(path.join(older.folder, '01.wav')))
  // Down at the bottom doesn't move either.
  controls.handle(named('down'))
  run()
  t.is(previews().length, 1)

  // Without a stand-in, the preview comes on the next tick.
  const real = controlsFor(directory)
  real.controls.handle(press('`'))
  real.controls.handle(named('down'))
  t.false(real.output.played.some((hit) => hit.id === 'set-preview'))
  await delay(10)
  t.true(real.output.played.some((hit) => hit.id === 'set-preview'))
})

test('the newest preview cuts off the one before, and a set passed over stays quiet', (t) => {
  const { directory, save } = slicesFolder(t)
  const third = save('third', 2)
  const second = save('second', 2)
  save('first', 2)
  const { controls, output, run, previews } = deferredControls(directory)
  controls.handle(press('`'))
  // Two moves before either is read: only the set landed on plays.
  controls.handle(named('down'))
  controls.handle(named('down'))
  run()
  t.is(previews().length, 1)
  t.is(
    output.sounds.get('set-preview'),
    loadPadSample(path.join(third.folder, '01.wav'))
  )
  controls.handle(named('up'))
  run()
  t.is(previews().length, 2)
  t.is(
    output.sounds.get('set-preview'),
    loadPadSample(path.join(second.folder, '01.wav'))
  )
  // Each plays in the same choke group, so it cuts off the one sounding.
  t.true(previews().every((hit) => hit.options.chokeGroup === 'set-preview'))
})

test('closing the list cuts off the preview, and one not yet read never plays', (t) => {
  const { directory, save } = slicesFolder(t)
  save('older', 2)
  save('newer', 2)
  const { controls, output, run, previews } = deferredControls(directory)
  controls.handle(press('`'))
  controls.handle(named('down'))
  run()
  t.is(previews().length, 1)
  controls.handle(named('escape'))
  t.is(output.choked.at(-1)?.group, 'set-preview')

  // Esc before the set is read.
  controls.handle(press('`'))
  controls.handle(named('down'))
  controls.handle(named('escape'))
  run()
  t.is(previews().length, 1)

  // Loading a set closes the list too, and works as before.
  controls.handle(press('`'))
  controls.handle(named('down'))
  const choked = output.choked.length
  controls.handle(named('return'))
  run()
  t.is(previews().length, 1)
  t.is(output.choked.length, choked + 1)
  t.is(controls.getState().sets, undefined)
  t.is(controls.getState().parameter, 'sample')
})

test('a set that cannot be read stays quiet, without a message', (t) => {
  const { directory, save } = slicesFolder(t)
  const broken = save('broken', 2)
  const gone = save('gone', 2)
  save('fine', 2)
  const { machine, controls, run, previews } = deferredControls(directory)
  controls.handle(press('`'))
  fs.writeFileSync(path.join(broken.folder, '01.wav'), 'not a wav')
  fs.rmSync(gone.folder, { recursive: true })
  const { message } = machine.getState()
  controls.handle(named('down'))
  t.notThrows(run)
  controls.handle(named('down'))
  t.notThrows(run)
  t.deepEqual(previews(), [])
  t.is(machine.getState().message, message)
  t.is(controls.getState().setIndex, 2)
})

test('a preview is cut to two seconds and fades out', (t) => {
  const short = new Float32Array(SYNTH_RATE).fill(0.5)
  t.is(previewClip(short), short)
  const long = new Float32Array(SYNTH_RATE * 5).fill(0.5)
  const clip = previewClip(long)
  t.is(clip.length, PREVIEW_SECONDS * SYNTH_RATE)
  t.is(clip[0], 0.5)
  t.is(clip.at(-1), 0)
  t.true(clip.at(-100)! < 0.5)
  // The set's own slice is left as it was.
  t.is(long.at(-1), 0.5)
})

test('the app shows the list in place of the Sounds table, with its keys', async (t) => {
  const { directory, save } = slicesFolder(t)
  save('drum-loop', 8)
  save('hum', 3, 'instrument')
  const { machine } = makeMachine()
  const stdin = render(
    <App
      machine={machine}
      outputName="test"
      outputKind="silent"
      initialView="sounds"
      slicesFolder={directory}
    />
  )
  await delay(20)
  t.true((stdin.lastFrame() ?? '').includes('` sets'))
  stdin.stdin.write('`')
  await delay(20)
  const frame = stdin.lastFrame() ?? ''
  t.true(frame.includes('Load a sample set onto the pads'))
  t.regex(frame, /› drum-loop +8 slices +hits +Kick to Mid tom/v)
  t.regex(frame, /hum +3 slices +instrument +Kick to Clap/v)
  t.true(frame.includes('Enter load it'))
  t.false(frame.includes('level'))
  stdin.stdin.write('\r')
  await delay(20)
  const loaded = stdin.lastFrame() ?? ''
  t.true(loaded.includes('Loaded drum-loop onto 8 pads'))
  t.true(loaded.includes('01.wav'))
  stdin.unmount()
})

test('the help names the key, and the pads cannot take it', (t) => {
  const rows = HELP_SECTIONS.flatMap(([, keys]) => keys)
  t.true(
    rows.some(([key, what]) => key === '`' && what === 'load a sample set')
  )
  const keys = PADS.map((pad) => pad.key)
  t.is(
    padKeysProblem(['`', ...keys.slice(1)]),
    "--padKeys can't use `, which is already load a sample set"
  )
})

/**
Run `tdrums export` with the slices folder pointed at `directory`.
*/
const exportWith = (directory: string, bankFile: string, ...flags: string[]) =>
  spawnSync(process.execPath, [bin, 'export', ...flags, '--bank', bankFile], {
    encoding: 'utf8',
    // eslint-disable-next-line @typescript-eslint/naming-convention
    env: { ...process.env, TSOUNDKIT_SLICES_DIR: directory },
  })

test('--slices puts a set on the pads for an export, without saving it', (t) => {
  const { directory, save } = slicesFolder(t)
  const { folder } = save('drum-loop', 3)
  const bankFile = path.join(directory, 'bank.json')
  saveBank(bankFile, createBank())
  const saved = fs.readFileSync(bankFile, 'utf8')
  const plain = path.join(directory, 'plain.wav')
  const sliced = path.join(directory, 'sliced.wav')
  const byHand = path.join(directory, 'by-hand.wav')
  t.is(exportWith(directory, bankFile, plain).status, 0)
  const result = exportWith(
    directory,
    bankFile,
    sliced,
    '--slices',
    'Drum Loop'
  )
  t.is(result.status, 0, result.stderr)
  t.is(result.stderr, '')
  t.is(fs.readFileSync(bankFile, 'utf8'), saved)
  // The same as a bank with the slices put on its pads by hand.
  const bank = createBank()
  const files = sliceSetFiles(folder)
  saveBank(bankFile, {
    ...bank,
    pads: {
      ...bank.pads,
      kick: { ...bank.pads.kick, sample: files[0] },
      snare: { ...bank.pads.snare, sample: files[1] },
      clap: { ...bank.pads.clap, sample: files[2] },
    },
  })
  t.is(exportWith(directory, bankFile, byHand).status, 0)
  t.notDeepEqual(fs.readFileSync(sliced), fs.readFileSync(plain))
  t.deepEqual(fs.readFileSync(sliced), fs.readFileSync(byHand))
})

test('--slices with a name that is not a set lists the sets, or how to make one', (t) => {
  const { directory, save } = slicesFolder(t)
  const bankFile = path.join(directory, 'bank.json')
  const file = path.join(directory, 'beat.mid')
  const none = exportWith(directory, bankFile, file, '--slices', 'loop')
  t.is(none.status, 1)
  t.regex(
    none.stderr,
    /There's no sample set called "loop"\. No sample sets yet/v
  )
  t.regex(none.stderr, /tSampler/v)
  save('drum-loop', 2)
  save('hum', 2, 'instrument')
  const wrong = exportWith(directory, bankFile, file, '--slices', 'loop')
  t.is(wrong.status, 1)
  t.regex(wrong.stderr, /Sets: drum-loop, hum/v)
  t.false(fs.existsSync(file))
})

test('--help lists --slices', (t) => {
  const help = spawnSync(process.execPath, [bin, '--help'], {
    encoding: 'utf8',
  })
  t.regex(help.stdout, /--slices +A sample set saved by tSampler/v)
  t.regex(help.stdout, /` +load a sample set/v)
})

test('the pads column shows for every set or for none', (t) => {
  const sets = [
    {
      name: 'snare',
      folder: '/s/snare',
      slices: 1,
      kind: 'hits' as const,
      modified: new Date(),
    },
    {
      name: 'kitchen-pots-and-pans',
      folder: '/s/pots',
      slices: 12,
      kind: 'hits' as const,
      modified: new Date(),
    },
  ]
  // Room for "Kick" but not "Kick to Cowbell": neither row shows its pads.
  const lines = setLines(sets, 50)
  t.false(lines[0]!.includes('Kick'), lines[0])
  t.false(lines[1]!.includes('Kick'), lines[1])
  const wide = setLines(sets, 78)
  t.true(wide[0]!.endsWith('Kick'))
  t.true(wide[1]!.endsWith('Kick to Cowbell'))
})

test('the line under the list shortens to fit, whole', (t) => {
  t.is(
    setsNote(78),
    'Slice 1 goes on the kick, 2 on the snare and so on; U undoes it.'
  )
  for (const width of [58, 42, 30, 10]) {
    t.true(setsNote(width).length <= width || width < 12, `${width}`)
    t.true(setsNote(width).endsWith('U undoes it.'))
  }
})

test('with no sets, the how-to wraps at word ends', async (t) => {
  const app = render(
    <SampleSets sets={[]} selected={0} width={42} height={14} />
  )
  await delay(10)
  const lines = (app.lastFrame() ?? '').split('\n')
  for (const line of lines) {
    t.true(line.length <= 42, line)
    t.false(line.startsWith(' '), line)
  }

  t.true(lines.includes('come back.'))
  app.unmount()
})
