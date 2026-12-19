import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import { SHARED_KEYS } from '@gfargo/tsoundkit/keymap'
import {
  listSampleSets,
  loadSetPreview,
  type SampleSetInfo,
  type SetPickerState,
} from '@gfargo/tsoundkit/sample-sets'
import { saveSliceSet, type SliceKind } from '@gfargo/tsoundkit/slices'
import { createAudioWorker } from '@gfargo/tsoundkit/worker'
import {
  FakeTime,
  delay,
  eventually,
  keyPress,
  namedKey,
  temporaryFolder,
} from '@gfargo/tsoundkit/testing'
import { createBank, loadBank, saveBank } from '../bank.js'
import { PADS } from '../drums/pads.js'
import {
  findSliceSet,
  padRange,
  padsWithSet,
  setLoadedText,
  sliceSetFiles,
} from '../drums/slice-sets.js'
import { MAX_SAMPLE_SECONDS } from '../drums/sounds.js'
import { SYNTH_RATE } from '../drums/synth.js'
import { DrumMachine } from '../machine.js'
import App from '../ui/app.js'
import { Controls } from '../ui/controls.js'
import { helpSections } from '../ui/help.js'
import { APP_KEYS, KEYS, padKeysReason, sharedAction } from '../ui/keys.js'
import SampleSets, { setsNote } from '../ui/sample-sets.js'
import { RecordingOutput } from './helpers.js'

const bin = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'bin.js'
)

const RATE = 22_050

type Teardown = { teardown: (callback: () => void) => void }

/**
A slices folder, and a way to save sets in it the way tSampler does. Slice
`n` (from 0) is 100 × (n + 1) frames long, so each can be told apart by its
length on a pad.
*/
const slicesFolder = (t: Teardown) => {
  const directory = temporaryFolder('tdrums-slices-', t)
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

test('` lists sets of hits before instruments, each newest first', (t) => {
  const { directory, save } = slicesFolder(t)
  save('old-loop', 4)
  save('hum', 3, 'instrument')
  save('new-loop', 8, 'hits')
  fs.mkdirSync(path.join(directory, 'not-a-set'))
  const { controls } = controlsFor(directory)
  controls.handle(keyPress('`'))
  t.deepEqual(
    controls
      .getState()
      .sets?.sets.map((set) => [set.name, set.slices, set.kind]),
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
  const sets = listSampleSets(directory)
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

const controlsFor = (directory: string, view: 'pads' | 'sounds' = 'pads') => {
  const made = makeMachine()
  const controls = new Controls({
    machine: made.machine,
    initialView: view,
    slicesFolder: directory,
  })
  const previews = () =>
    made.output.played.filter((hit) => hit.id === 'set-preview')
  return { ...made, controls, previews }
}

test('` opens the picker on the Sounds screen, and Enter loads the marked set', (t) => {
  const { directory, save } = slicesFolder(t)
  save('older', 2)
  const newer = save('newer', 4)
  const { machine, controls } = controlsFor(directory)
  controls.handle(keyPress('`'))
  const { view, sets } = controls.getState()
  t.is(view, 'sounds')
  t.deepEqual(
    sets?.sets.map((set) => set.name),
    ['newer', 'older']
  )
  t.is(sets?.index, 0)
  controls.handle(namedKey('down'))
  controls.handle(namedKey('down'))
  t.is(controls.getState().sets?.index, 1)
  controls.handle(namedKey('up'))
  controls.handle(namedKey('up'))
  t.is(controls.getState().sets?.index, 0)
  controls.handle(namedKey('return'))
  t.is(controls.getState().sets, undefined)
  // The sample column is picked, so the pads' new samples show.
  t.is(controls.getState().parameter, 'sample')
  t.is(machine.bank.pads.rim.sample, path.join(newer.folder, '04.wav'))
  t.is(machine.getState().message, 'Loaded newer onto 4 pads')
  // Enter didn't arm recording while the picker was open.
  t.false(machine.getState().recording)
  controls.handle(keyPress('u'))
  t.is(machine.bank.pads.kick.sample, undefined)
})

test('with a worker, a set is read off the main thread and the pads keep playing until it is', async (t) => {
  const { directory, save } = slicesFolder(t)
  const first = save('first', 3)
  const second = save('second', 2)
  const made = makeMachine()
  const worker = createAudioWorker()
  t.teardown(async () => worker.close())
  const controls = new Controls({
    machine: made.machine,
    slicesFolder: directory,
    worker,
  })
  controls.handle(keyPress('`'))
  // The newest first: second, then first.
  controls.handle(namedKey('down'))
  controls.handle(namedKey('return'))
  t.is(made.machine.getState().message, 'Reading first…')
  // Nothing is on the pads yet, and picking another cancels the first.
  t.is(made.machine.bank.pads.kick.sample, undefined)
  controls.handle(namedKey('up'))
  controls.handle(namedKey('return'))
  await eventually(() => made.machine.bank.pads.kick.sample !== undefined)
  t.is(made.machine.bank.pads.kick.sample, path.join(second.folder, '01.wav'))
  t.is(made.machine.bank.pads.clap.sample, undefined)
  t.is(made.machine.getState().message, 'Loaded second onto 2 pads')
  t.not(first.folder, second.folder)
})

test('with a worker, , and . read the next sample off the main thread', async (t) => {
  const { directory, save } = slicesFolder(t)
  const { folder } = save('hits', 3)
  const made = makeMachine()
  const worker = createAudioWorker()
  t.teardown(async () => worker.close())
  const controls = new Controls({
    machine: made.machine,
    initialView: 'sounds',
    sampleFolder: folder,
    slicesFolder: directory,
    worker,
  })
  for (let index = 0; index < 4; index++) {
    controls.handle(namedKey('right'))
  }

  t.is(controls.getState().parameter, 'sample')
  // Twice before the first is read: it steps on from where it's going.
  controls.handle(keyPress('.'))
  controls.handle(keyPress('.'))
  await eventually(
    () => made.machine.bank.pads.kick.sample === path.join(folder, '02.wav')
  )
  t.is(made.machine.getState().message, 'Kick: 02.wav')
})

test('` is the shared key for the sample sets', (t) => {
  t.is(sharedAction(keyPress('`')), 'sampleSets')
  t.deepEqual(KEYS.sampleSets?.keys, SHARED_KEYS.sampleSets.keys)
  t.false('sets' in APP_KEYS)
})

test('Esc or ` closes the picker without loading anything', (t) => {
  const { directory, save } = slicesFolder(t)
  save('loop', 2)
  const { machine, controls } = controlsFor(directory, 'sounds')
  controls.handle(keyPress('`'))
  controls.handle(namedKey('escape'))
  t.is(controls.getState().sets, undefined)
  controls.handle(keyPress('`'))
  t.not(controls.getState().sets, undefined)
  controls.handle(keyPress('`'))
  t.is(controls.getState().sets, undefined)
  t.is(machine.bank.pads.kick.sample, undefined)
  t.false(machine.getState().canUndo)
})

test('while the picker is open, other keys wait, but the pads and Space still play', (t) => {
  const { directory, save } = slicesFolder(t)
  save('loop', 2)
  const { machine, controls, output } = controlsFor(directory)
  controls.handle(keyPress('`'))
  const pattern = structuredClone(machine.currentPattern)
  controls.handle(keyPress('\\', { type: 'press' }))
  controls.handle(keyPress('\\', { type: 'press' }))
  controls.handle(namedKey('tab'))
  controls.handle(keyPress('.'))
  controls.handle(keyPress('2'))
  t.deepEqual(machine.currentPattern, pattern)
  t.is(machine.bank.current, 0)
  t.is(controls.getState().view, 'sounds')
  t.not(controls.getState().sets, undefined)
  const before = output.played.length
  controls.handle(keyPress('z'))
  t.true(output.played.length > before)
  controls.handle(namedKey('space'))
  t.true(machine.getState().playing)
})

const pickerState = (
  sets: SampleSetInfo[],
  change: Partial<SetPickerState> = {}
): SetPickerState => ({
  sets,
  index: 0,
  directory: '/s',
  problems: {},
  ...change,
})

const info = (
  name: string,
  slices: number,
  kind: SliceKind = 'hits'
): SampleSetInfo => ({
  name,
  folder: `/s/${name}`,
  slices,
  kind,
  modified: new Date(),
  roots: [],
})

test('with no sets saved, the picker says how to make one and Enter closes it', async (t) => {
  const { directory } = slicesFolder(t)
  const { machine, controls } = controlsFor(directory)
  controls.handle(keyPress('`'))
  t.deepEqual(controls.getState().sets?.sets, [])
  controls.handle(namedKey('return'))
  t.is(controls.getState().sets, undefined)
  t.false(machine.getState().canUndo)
  const app = render(
    <SampleSets state={pickerState([], { directory })} width={78} height={20} />
  )
  await delay(10)
  const frame = app.lastFrame() ?? ''
  t.true(frame.includes('Load a sample set onto the pads'))
  t.true(frame.includes('tSampler'))
  app.unmount()
})

test('a set that has gone since the picker opened is marked, and the picker stays open', (t) => {
  const { directory, save } = slicesFolder(t)
  save('loop', 2)
  const gone = save('gone', 2)
  const { machine, controls } = controlsFor(directory)
  controls.handle(keyPress('`'))
  t.is(controls.getState().sets?.sets[0]?.name, 'gone')
  fs.rmSync(gone.folder, { recursive: true })
  controls.handle(namedKey('return'))
  t.deepEqual(controls.getState().sets?.problems, {
    gone: 'not a slice set',
  })
  t.is(machine.bank.pads.kick.sample, undefined)
  t.false(machine.getState().canUndo)
  // Another set still loads.
  controls.handle(namedKey('down'))
  controls.handle(namedKey('return'))
  t.is(controls.getState().sets, undefined)
  t.is(machine.getState().message, 'Loaded loop onto 2 pads')
})

test('a set with no slice a pad can use is marked, and the pads keep their sounds', (t) => {
  const { directory, save } = slicesFolder(t)
  const { folder } = save('broken', 2)
  fs.writeFileSync(path.join(folder, '01.wav'), 'not a wav')
  fs.writeFileSync(path.join(folder, '02.wav'), 'not a wav')
  const { machine, controls } = controlsFor(directory)
  controls.handle(keyPress('`'))
  controls.handle(namedKey('return'))
  t.not(controls.getState().sets, undefined)
  t.deepEqual(controls.getState().sets?.problems, {
    broken: 'no slice could be used',
  })
  t.is(machine.bank.pads.kick.sample, undefined)
  t.false(machine.getState().canUndo)
})

test('moving to a set plays its first slice as recorded; opening the picker plays nothing', async (t) => {
  const { directory, save } = slicesFolder(t)
  const older = save('older', 3)
  save('newer', 2)
  const { controls, output, previews } = controlsFor(directory)
  controls.handle(keyPress('`'))
  // Up at the top doesn't move, so nothing plays.
  controls.handle(namedKey('up'))
  await delay(50)
  t.deepEqual(previews(), [])
  controls.handle(namedKey('down'))
  // Read in the background, not while the key is handled.
  t.deepEqual(previews(), [])
  await eventually(() => previews().length > 0, { ms: 20_000, every: 5 })
  t.is(previews().length, 1)
  t.like(previews()[0]!.options, { gain: 0.7, chokeGroup: 'set-preview' })
  const sound = output.sounds.get('set-preview')!
  // The first slice (100 frames at 22,050 Hz) at tDrums's rate.
  t.is(sound.length, sliceLength(0))
  // Not turned up: the pads play a set as it was recorded, and so does
  // its preview.
  t.deepEqual(
    sound,
    await loadSetPreview(older.folder, { sampleRate: SYNTH_RATE })
  )
  t.true(Math.max(...sound) <= 0.5)
  // Down at the bottom doesn't move either.
  controls.handle(namedKey('down'))
  await delay(50)
  t.is(previews().length, 1)
})

test('the newest preview cuts off the one before, and a set passed over stays quiet', async (t) => {
  const { directory, save } = slicesFolder(t)
  save('third', 4)
  save('second', 2)
  save('first', 2)
  const { controls, output, previews } = controlsFor(directory)
  controls.handle(keyPress('`'))
  // Two moves before either is read: only the set landed on plays.
  controls.handle(namedKey('down'))
  controls.handle(namedKey('down'))
  await eventually(() => previews().length > 0, { ms: 20_000, every: 5 })
  await delay(50)
  t.is(previews().length, 1)
  t.is(output.sounds.get('set-preview')!.length, sliceLength(0))
  t.is(controls.getState().sets?.sets[2]?.name, 'third')
  controls.handle(namedKey('up'))
  await eventually(() => previews().length > 1, { ms: 20_000, every: 5 })
  t.is(previews().length, 2)
  // Each plays in the same choke group, so it cuts off the one sounding.
  t.true(previews().every((hit) => hit.options.chokeGroup === 'set-preview'))
})

test('closing the picker cuts off the preview, and one not yet read never plays', async (t) => {
  const { directory, save } = slicesFolder(t)
  save('older', 2)
  save('newer', 2)
  const { controls, output, previews } = controlsFor(directory)
  controls.handle(keyPress('`'))
  controls.handle(namedKey('down'))
  await eventually(() => previews().length > 0, { ms: 20_000, every: 5 })
  t.is(previews().length, 1)
  controls.handle(namedKey('escape'))
  t.is(output.choked.at(-1)?.group, 'set-preview')

  // Esc before the set is read.
  controls.handle(keyPress('`'))
  controls.handle(namedKey('down'))
  controls.handle(namedKey('escape'))
  await delay(50)
  t.is(previews().length, 1)

  // Loading a set stops the preview and closes the picker too.
  controls.handle(keyPress('`'))
  controls.handle(namedKey('down'))
  const choked = output.choked.length
  controls.handle(namedKey('return'))
  await delay(50)
  t.is(previews().length, 1)
  t.true(output.choked.length > choked)
  t.is(output.choked.at(-1)?.group, 'set-preview')
  t.is(controls.getState().sets, undefined)
  t.is(controls.getState().parameter, 'sample')
})

test('a set that cannot be heard is marked with why, without a message', async (t) => {
  const { directory, save } = slicesFolder(t)
  const broken = save('broken', 2)
  const gone = save('gone', 2)
  save('fine', 2)
  const { machine, controls, previews } = controlsFor(directory)
  controls.handle(keyPress('`'))
  fs.writeFileSync(path.join(broken.folder, '01.wav'), 'not a wav')
  fs.rmSync(gone.folder, { recursive: true })
  const { message } = machine.getState()
  controls.handle(namedKey('down'))
  await eventually(
    () => controls.getState().sets?.problems['gone'] !== undefined,
    { ms: 20_000, every: 5 }
  )
  controls.handle(namedKey('down'))
  await eventually(
    () => controls.getState().sets?.problems['broken'] !== undefined,
    { ms: 20_000, every: 5 }
  )
  t.deepEqual(previews(), [])
  t.deepEqual(
    Object.keys(controls.getState().sets?.problems ?? {}).toSorted(),
    ['broken', 'gone']
  )
  t.is(machine.getState().message, message)
  t.is(controls.getState().sets?.index, 2)
})

test('the app shows the picker in place of the Sounds table, with its keys', async (t) => {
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
  t.regex(frame, /› drum-loop +hits, 8 slices/v)
  t.regex(frame, /hum +instrument, 3 slices/v)
  // The pads the marked set fills, under the list.
  t.true(frame.includes('(Kick to Mid tom); U undoes it.'))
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
  const rows = helpSections().flatMap(([, keys]) => keys)
  t.true(
    rows.some(([key, what]) => key === '`' && what === 'load a sample set')
  )
  const keys = PADS.map((pad) => pad.key)
  t.is(
    padKeysReason(['`', ...keys.slice(1)]),
    "can't use `, which is already load a sample set"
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
    /There's no sample set called "loop"\. No sample sets saved in .+ yet\./v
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

test('the line under the list names the pads the marked set fills', (t) => {
  t.is(
    setsNote(info('drum-loop', 8), 90),
    'Slice 1 goes on the kick, 2 on the snare and so on (Kick to Mid tom); U undoes it.'
  )
  t.is(
    setsNote(info('pots', 40), 90),
    `Slice 1 goes on the kick, 2 on the snare and so on (Kick to ${PADS.at(-1)!.name}); U undoes it.`
  )
  t.is(
    setsNote(info('snare', 1), 90),
    'Its one slice goes on the kick; U undoes it.'
  )
  t.is(
    setsNote(undefined, 78),
    'Slice 1 goes on the kick, 2 on the snare and so on; U undoes it.'
  )
})

test('the line under the list shortens to fit, whole', (t) => {
  for (const set of [undefined, info('snare', 1), info('drum-loop', 8)]) {
    for (const width of [78, 58, 42, 30, 10]) {
      const note = setsNote(set, width)
      t.true(note.length <= width || width < 12, `${width}: ${note}`)
      t.true(note.endsWith('U undoes it.'))
    }
  }

  t.is(
    setsNote(info('drum-loop', 8), 42),
    'Fills Kick to Mid tom; U undoes it.'
  )
})

test('with no sets, the how-to wraps at word ends', async (t) => {
  const app = render(
    <SampleSets state={pickerState([])} width={42} height={14} />
  )
  await delay(10)
  const lines = (app.lastFrame() ?? '').split('\n')
  for (const line of lines) {
    t.true(line.length <= 42, line)
    t.false(line.startsWith(' '), line)
  }

  t.true(lines.some((line) => line.endsWith('come back.')))
  app.unmount()
})
