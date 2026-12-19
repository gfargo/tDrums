import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import {
  createBank,
  defaultBankPath,
  loadBank,
  parseBank,
  PATTERN_SLOTS,
  saveBank,
  TRACKS,
} from '../bank.js'
import { findKit, KITS } from '../drums/kits.js'
import { PAD_ROWS, PADS, trackForKey } from '../drums/pads.js'
import { kitSounds, shapeSound } from '../drums/sounds.js'
import { patternToMidi, patternToWav, renderPattern } from '../export.js'
import { hitsAt } from '../hits.js'
import {
  clearTrack,
  createPattern,
  cycleStep,
  euclidean,
  extendPattern,
  fillEuclidean,
  getStep,
  hitCount,
  isEmpty,
  parsePattern,
  pasteTrack,
  patternFromText,
  setLength,
  setStep,
  shiftTrack,
  toggleStep,
} from '../sequencer/pattern.js'
import { clampSwing, clampTempo, Transport } from '../sequencer/transport.js'
import { FakeTime } from './helpers.js'
import { readMidi, type ReadNote } from './midi-reader.js'

test('pattern steps toggle and cycle through accent and ghost', (t) => {
  let pattern = createPattern(2, 8)
  pattern = toggleStep(pattern, 0, 3)
  t.is(getStep(pattern, 0, 3), 2)
  pattern = toggleStep(pattern, 0, 3)
  t.is(getStep(pattern, 0, 3), 0)
  const levels = []
  for (let index = 0; index < 4; index++) {
    pattern = cycleStep(pattern, 1, 0)
    levels.push(getStep(pattern, 1, 0))
  }

  t.deepEqual(levels, [2, 3, 1, 0])
  t.true(isEmpty(pattern))
})

test('patterns are immutable', (t) => {
  const pattern = createPattern(1, 8)
  const changed = setStep(pattern, 0, 0, 3)
  t.is(getStep(pattern, 0, 0), 0)
  t.is(getStep(changed, 0, 0), 3)
  t.is(setStep(pattern, 5, 0, 3), pattern)
})

test('patterns read from text', (t) => {
  const pattern = patternFromText(3, { 0: 'X... x... o...', 2: 'x' })
  t.is(pattern.length, 12)
  t.is(getStep(pattern, 0, 0), 3)
  t.is(getStep(pattern, 0, 4), 2)
  t.is(getStep(pattern, 0, 8), 1)
  t.is(getStep(pattern, 2, 0), 2)
  t.is(getStep(clearTrack(pattern, 0), 0, 0), 0)
})

test('lengthening a pattern repeats it; shortening keeps the steps', (t) => {
  const pattern = patternFromText(1, { 0: 'x.x.' })
  const longer = extendPattern(pattern, 8)
  t.is(longer.length, 8)
  t.is(getStep(longer, 0, 4), 2)
  t.is(getStep(longer, 0, 6), 2)
  const shorter = setLength(longer, 2)
  t.is(shorter.length, 2)
  t.is(getStep(setLength(shorter, 8), 0, 4), 2)
})

test('saved patterns are repaired when read', (t) => {
  const pattern = parsePattern({ length: 999, tracks: [[3, 9, 'x', 1]] }, 2)
  t.is(pattern.length, 64)
  t.is(pattern.tracks.length, 2)
  t.deepEqual(pattern.tracks[0]!.slice(0, 4), [3, 0, 0, 1])
  t.is(parsePattern('nonsense', 2).length, 16)
})

test('the transport hands out steps ahead of time', (t) => {
  const time = new FakeTime()
  const steps: Array<[number, number]> = []
  const transport = new Transport({
    clock: time.clock,
    timers: time.timers,
    tempo: 120,
    onStep(index, at) {
      steps.push([index, at])
    },
  })
  transport.start(1)
  time.advance(1.5)
  // At 120 BPM a sixteenth is 125 ms; steps up to 1.6 s are scheduled.
  t.deepEqual(
    steps.map(([index]) => index),
    [0, 1, 2, 3, 4]
  )
  t.is(steps[4]![1], 1.5)
  transport.stop()
  time.advance(1)
  t.is(steps.length, 5)
})

test('after a stall the transport skips missed steps instead of bunching them', (t) => {
  const time = new FakeTime()
  const steps: Array<[number, number]> = []
  const transport = new Transport({
    clock: time.clock,
    timers: time.timers,
    tempo: 120,
    swing: 66,
    onStep(index, at) {
      steps.push([index, at])
    },
  })
  transport.start(1)
  time.advance(0.5)
  const before = steps.length
  // No timer runs for 10 s, then one tick comes.
  time.time += 10
  transport.tick()
  const after = steps.slice(before)
  t.true(after.length <= 2)
  for (const [index, at] of after) {
    t.true(at >= time.time)
    // Off-beats stay on odd steps, so swing still lands on them.
    const straight = 1 + index * 0.125
    t.is(index % 2 === 1, at > straight + 1e-9)
  }

  transport.stop()
})

test('steps from before a long-ago stall are forgotten', (t) => {
  const time = new FakeTime()
  const transport = new Transport({
    clock: time.clock,
    timers: time.timers,
    tempo: 120,
    onStep() {
      // Nothing to play.
    },
  })
  transport.start(0)
  time.advance(2)
  for (let stall = 0; stall < 5; stall++) {
    time.stall(100)
    time.advance(1)
  }

  const { history } = transport as unknown as { history: Map<number, number> }
  t.true(history.size <= 256, String(history.size))
  // Not one of the steps from the first two seconds.
  t.true(transport.nearestStep(0)!.index > 256)
  transport.stop()
})

test('swing delays the off-beat steps', (t) => {
  const time = new FakeTime()
  const steps: number[] = []
  const transport = new Transport({
    clock: time.clock,
    timers: time.timers,
    tempo: 120,
    swing: 75,
    onStep(_index, at) {
      steps.push(at)
    },
  })
  transport.start(0)
  time.advance(0.3)
  t.is(steps[0], 0)
  t.is(steps[1], 0.125 + 0.0625)
  t.is(steps[2], 0.25)
})

test('tempo changes apply from the next step', (t) => {
  const time = new FakeTime()
  const steps: number[] = []
  const transport = new Transport({
    clock: time.clock,
    timers: time.timers,
    tempo: 120,
    lookahead: 0.01,
    onStep(_index, at) {
      steps.push(at)
    },
  })
  transport.start(0)
  transport.tempo = 60
  time.advance(0.6)
  t.deepEqual(steps.slice(0, 3), [0, 0.125, 0.375])
})

test('the nearest step quantizes a time', (t) => {
  const time = new FakeTime()
  const transport = new Transport({
    clock: time.clock,
    timers: time.timers,
    tempo: 120,
    onStep() {
      // Nothing to play.
    },
  })
  t.is(transport.nearestStep(0), undefined)
  transport.start(0)
  time.advance(0.3)
  t.deepEqual(transport.nearestStep(0.26), {
    index: 2,
    time: 0.25,
    scheduled: true,
  })
  const ahead = transport.nearestStep(2)
  t.false(ahead!.scheduled)
})

test('tempo and swing are kept in range', (t) => {
  t.is(clampTempo(10), 30)
  t.is(clampTempo(500), 300)
  t.is(clampTempo(NaN), 100)
  t.is(clampSwing(20), 50)
  t.is(clampSwing(90), 75)
})

test('every pad has a key, a sound and a place on the grid', (t) => {
  t.is(PADS.length, TRACKS)
  t.is(new Set(PADS.map((pad) => pad.key)).size, PADS.length)
  t.is(PAD_ROWS.flat().length, PADS.length)
  for (const [track, pad] of PADS.entries()) {
    t.is(trackForKey(pad.key), track)
  }

  t.is(trackForKey('p'), undefined)
})

test('every kit makes clean sounds for every pad', (t) => {
  for (const kit of KITS) {
    const { sounds } = kitSounds(kit)
    for (const pad of PADS) {
      const sound = sounds[pad.id]
      t.true(sound.length > 100, `${kit.name} ${pad.id} is too short`)
      let peak = 0
      for (const value of sound) {
        t.false(Number.isNaN(value))
        peak = Math.max(peak, Math.abs(value))
      }

      t.true(peak > 0.5 && peak <= 0.91, `${kit.name} ${pad.id} peak ${peak}`)
    }
  }

  t.is(findKit('dusty')?.name, 'Dusty')
  t.is(findKit('nope'), undefined)
})

test('tuning and decay reshape a sound', (t) => {
  const sound = kitSounds(KITS[0]!).sounds.snare
  const settings = { level: 1, pan: 0, tune: 0, decay: 1, mute: false }
  t.deepEqual(shapeSound(sound, settings), sound)
  t.true(
    shapeSound(sound, { ...settings, tune: 12 }).length < sound.length * 0.6
  )
  const short = shapeSound(sound, { ...settings, decay: 0.5 })
  t.true(short.length <= Math.ceil(sound.length * 0.5) + 1)
  t.true(Math.abs(short.at(-1)!) < 1e-6)
})

test('a new bank has demo patterns and repairs bad saves', (t) => {
  const bank = createBank()
  t.is(bank.patterns.length, PATTERN_SLOTS)
  t.false(isEmpty(bank.patterns[0]!))
  t.true(isEmpty(bank.patterns.at(-1)!))
  const repaired = parseBank({
    tempo: 9999,
    swing: 'x',
    current: 42,
    patterns: [],
  })
  t.is(repaired.tempo, 300)
  t.is(repaired.swing, 50)
  t.is(repaired.current, 7)
  t.is(repaired.patterns.length, PATTERN_SLOTS)
})

test('banks are saved and loaded', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-test-'))
  const file = path.join(directory, 'nested', 'bank.json')
  t.true(loadBank(file).isNew)
  const bank = { ...createBank(), tempo: 133 }
  saveBank(file, bank)
  const loaded = loadBank(file)
  t.false(loaded.isNew)
  t.is(loaded.bank.tempo, 133)
  t.deepEqual(loaded.bank.patterns[0], bank.patterns[0])

  fs.writeFileSync(file, '{ broken')
  const broken = loadBank(file)
  t.truthy(broken.problem)
  t.true(
    fs.readdirSync(path.dirname(file)).some((name) => name.includes('broken'))
  )
  fs.rmSync(directory, { recursive: true, force: true })
})

test('the bank lives in the usual config folder', (t) => {
  t.is(
    defaultBankPath(
      { XDG_CONFIG_HOME: '/x' }, // eslint-disable-line @typescript-eslint/naming-convention
      'linux',
      '/home/me'
    ),
    path.join('/x', 'tdrums', 'bank.json')
  )
  t.is(
    defaultBankPath({}, 'darwin', '/home/me'),
    path.join(
      '/home/me',
      'Library',
      'Application Support',
      'tdrums',
      'bank.json'
    )
  )
  t.is(
    defaultBankPath({}, 'linux', '/home/me'),
    path.join('/home/me', '.config', 'tdrums', 'bank.json')
  )
  t.is(
    defaultBankPath(
      { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' }, // eslint-disable-line @typescript-eslint/naming-convention
      'win32',
      'C:\\Users\\me'
    ),
    'C:\\Users\\me\\AppData\\Roaming\\tdrums\\bank.json'
  )
})

test('muted pads drop out of a step', (t) => {
  const bank = createBank()
  const kick = PADS.findIndex((pad) => pad.id === 'kick')
  const before = hitsAt(bank, 0, 0).map((hit) => hit.track)
  t.true(before.includes(kick))
  const muted = {
    ...bank,
    pads: { ...bank.pads, kick: { ...bank.pads.kick, mute: true } },
  }
  t.false(hitsAt(muted, 0, 0).some((hit) => hit.track === kick))
})

test('a pattern renders to audio and WAV', (t) => {
  const bank = createBank()
  const sounds = kitSounds(KITS[0]!)
  const audio = renderPattern(bank, sounds, 0)
  // One bar at 100 BPM is 2.4 s, plus a tail, in stereo.
  t.true(audio.length / 2 > 2.4 * 44_100)
  t.true(audio.some((value) => Math.abs(value) > 0.1))
  const wav = patternToWav(bank, sounds, 0)
  t.is(String.fromCodePoint(...wav.subarray(0, 4)), 'RIFF')
  t.true(renderPattern(bank, sounds, 0, 2).length > audio.length)
})

test('a pattern exports as a General MIDI drum track', (t) => {
  const bank = { ...createBank(), tempo: 96 }
  const midi = readMidi(patternToMidi(bank, 0))
  t.is(midi.format, 0)
  t.is(midi.tracks, 1)
  t.is(midi.ticksPerBeat, 96)
  t.is(midi.tempo, 96)
  t.is(midi.name, 'tDrums pattern 1')
  t.deepEqual(midi.timeSignature, [4, 4])
  // Every hit of the pattern, on channel 10, a sixteenth apart, at the
  // velocity its level gives, and half a step long.
  const velocity = { 1: 45, 2: 92, 3: 124 } as const
  const expected: ReadNote[] = []
  const pattern = bank.patterns[0]!
  for (let step = 0; step < pattern.length; step++) {
    for (const hit of hitsAt(bank, 0, step)) {
      expected.push({
        tick: step * 24,
        channel: 9,
        note: PADS[hit.track]!.midi,
        velocity: velocity[hit.level as 1 | 2 | 3],
        duration: 12,
      })
    }
  }

  const sorted = (notes: ReadNote[]) =>
    notes.toSorted((a, b) =>
      a.tick === b.tick ? a.note - b.note : a.tick - b.tick
    )
  t.true(expected.length > 0)
  t.deepEqual(sorted(midi.notes), sorted(expected))
  t.true(midi.notes.some((note) => note.note === 36 && note.tick === 0))
})

test('a MIDI export swings the offbeat sixteenths', (t) => {
  const bank = {
    ...createBank(),
    swing: 66,
    patterns: createBank().patterns.with(
      0,
      patternFromText(PADS.length, { 6: 'xxxx' })
    ),
  }
  const midi = readMidi(patternToMidi(bank, 0))
  // 66% swing pushes every second sixteenth about a third of a step late.
  t.deepEqual(
    midi.notes.map((note) => note.tick),
    [0, 32, 48, 80]
  )
})

test('MIDI note-offs come before note-ons at the same tick', (t) => {
  // Hits on every step of a 32nd-note grid would overlap; at sixteenths a
  // note ends before the next starts, and nothing is ever left hanging.
  const midi = readMidi(patternToMidi(createBank(), 4, 2))
  // No note starts again before it has ended.
  const retriggered: number[] = []
  const endOf = new Map<number, number>()
  for (const { tick, note, duration } of midi.notes) {
    if ((endOf.get(note) ?? 0) > tick) {
      retriggered.push(note)
    }

    endOf.set(note, tick + duration)
  }

  t.deepEqual(retriggered, [])
})

test('a MIDI export ends at the end of the pattern, not the last note', (t) => {
  // One kick on the first step of 16: the track should still last 2 loops.
  const bank = {
    ...createBank(),
    patterns: createBank().patterns.with(
      0,
      patternFromText(PADS.length, { 0: 'x...............' })
    ),
  }
  const midi = readMidi(patternToMidi(bank, 0, 2))
  t.is(midi.notes.length, 2)
  t.deepEqual(midi.ends, [16 * 2 * 24])
  t.deepEqual(
    midi.notes.map((note) => note.tick),
    [0, 16 * 24]
  )
})

const rowString = (
  pattern: ReturnType<typeof createPattern>,
  track: number,
  steps = pattern.length
) =>
  pattern.tracks[track]!.slice(0, steps)
    .map((level) => ['.', 'o', 'x', 'X'][level])
    .join('')

test('shifting a row wraps round the pattern and keeps hidden steps', (t) => {
  let pattern = patternFromText(2, { 0: 'X.x.o...' })
  pattern = setStep(pattern, 0, 9, 2)
  const right = shiftTrack(pattern, 0, 1)
  t.is(rowString(right, 0), '.X.x.o..')
  t.is(getStep(right, 0, 9), 2)
  const left = shiftTrack(pattern, 0, -1)
  t.is(rowString(left, 0), '.x.o...X')
  t.is(rowString(shiftTrack(left, 0, 1), 0), 'X.x.o...')
  // Other rows and a whole turn change nothing.
  t.is(right.tracks[1], pattern.tracks[1])
  t.is(shiftTrack(pattern, 0, 8), pattern)
  t.is(shiftTrack(pattern, 5, 1), pattern)
})

test('a pasted row repeats to fill a longer pattern', (t) => {
  const pattern = createPattern(2, 16)
  const pasted = pasteTrack(pattern, 1, [2, 0, 0, 3])
  t.is(rowString(pasted, 1), 'x..Xx..Xx..Xx..X')
  t.is(getStep(pasted, 1, 63), 3)
  t.is(pasted.tracks[0], pattern.tracks[0])
  t.is(pasteTrack(pattern, 1, []), pattern)
  t.is(pasteTrack(pasted, 1, [2, 0, 0, 3]), pasted)
})

test('Euclidean rhythms spread hits as evenly as they go', (t) => {
  const text = (hits: number, length: number) =>
    euclidean(hits, length)
      .map((hit) => (hit ? 'x' : '.'))
      .join('')
  t.is(text(3, 8), 'x..x..x.')
  t.is(text(4, 16), 'x...x...x...x...')
  t.is(text(5, 8), 'x.x.xx.x')
  t.is(text(0, 8), '........')
  t.is(text(9, 8), 'xxxxxxxx')
  t.is(text(1, 12), 'x...........')
})

test('a Euclidean fill replaces the row within the pattern length', (t) => {
  let pattern = patternFromText(1, { 0: 'XoX.....' })
  pattern = setStep(pattern, 0, 12, 3)
  t.is(hitCount(pattern, 0), 3)
  const filled = fillEuclidean(pattern, 0, 3)
  t.is(rowString(filled, 0), 'x..x..x.')
  t.is(getStep(filled, 0, 12), 3)
  t.is(hitCount(fillEuclidean(pattern, 0, 0), 0), 0)
})
