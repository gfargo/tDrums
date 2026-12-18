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
import { DEFAULT_TICKS_PER_BEAT } from '@gfargo/tsoundkit/midi'
import { encodeWav } from '@gfargo/tsoundkit/wav'
import {
  createBank,
  loadBank,
  parseBank,
  saveBank,
  SONG_LENGTH,
  type Bank,
} from '../bank.js'
import { kitSounds } from '../drums/sounds.js'
import { KITS } from '../drums/kits.js'
import { PADS } from '../drums/pads.js'
import { SYNTH_RATE } from '../drums/synth.js'
import {
  chainHits,
  chainToMidi,
  exportedHits,
  renderChain,
  renderPattern,
  repeatPattern,
  songChain,
} from '../export.js'
import { DrumMachine, songText } from '../machine.js'
import { getStep, patternFromText, setRowLength } from '../sequencer/pattern.js'
import App, { SongStrip, songWindow } from '../ui/app.js'
import { Controls } from '../ui/controls.js'
import { helpLayout } from '../ui/help.js'
import { FakeTime, RecordingOutput } from './helpers.js'
import { readMidi } from './midi-reader.js'

const KICK = PADS.findIndex((pad) => pad.id === 'kick')
const SNARE = PADS.findIndex((pad) => pad.id === 'snare')
const CLAP = PADS.findIndex((pad) => pad.id === 'clap')
const RIM = PADS.findIndex((pad) => pad.id === 'rim')

/**
Three one-bar patterns, each a single hit on its first step: a kick, a
snare and a clap. At 120 BPM each lasts 2 s.
*/
const songBank = (song: number[] = []): Bank => {
  const bank = createBank()
  const one = (track: number) =>
    patternFromText(PADS.length, { [track]: 'x...............' }, 16)
  return {
    ...bank,
    tempo: 120,
    current: 0,
    patterns: bank.patterns
      .with(0, one(KICK))
      .with(1, one(SNARE))
      .with(2, one(CLAP)),
    song,
  }
}

const setup = (song: number[] = []) => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock)
  const saved: Bank[] = []
  const machine = new DrumMachine({
    output,
    bank: songBank(song),
    timers: time.timers,
    lookahead: 0.1,
    countIn: 0,
    onBankChange(bank) {
      saved.push(bank)
    },
  })
  return { time, output, machine, saved }
}

const drums = (output: RecordingOutput) =>
  output.ids((hit) => !hit.id.startsWith('click'))

const press = (char: string, change: Partial<KeyPress> = {}): KeyPress => ({
  char,
  name: undefined,
  shift: false,
  ctrl: false,
  meta: false,
  type: undefined,
  ...change,
})

const delay = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

// The bank -----------------------------------------------------------------

test('a new bank has an empty song', (t) => {
  t.deepEqual(createBank().song, [])
})

test('a saved song comes back, and anything that is no pattern is dropped', (t) => {
  t.deepEqual(
    parseBank({ song: [0, 0, 1, 7, 8, -1, 2.5, '3', 2] }).song,
    [0, 0, 1, 7, 2]
  )
  t.deepEqual(parseBank({}).song, [])
  t.deepEqual(parseBank({ song: 'abc' }).song, [])
  t.is(
    parseBank({ song: Array.from({ length: 40 }, () => 1) }).song.length,
    SONG_LENGTH
  )
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-song-'))
  const file = path.join(folder, 'bank.json')
  saveBank(file, { ...createBank(), song: [2, 2, 0] })
  t.deepEqual(loadBank(file).bank.song, [2, 2, 0])
  fs.rmSync(folder, { recursive: true, force: true })
})

// Building the song --------------------------------------------------------

test('J adds the pattern being edited, Shift+J takes the last off, and U undoes', (t) => {
  const { machine } = setup()
  const controls = new Controls({ machine })
  controls.handle(press('j'))
  controls.handle(press('j'))
  controls.handle(press('2'))
  controls.handle(press('j'))
  controls.handle(press('3'))
  controls.handle(press('j'))
  t.deepEqual(machine.bank.song, [0, 0, 1, 2])
  t.is(machine.getState().message, 'Song: 1 1 2 3')
  controls.handle(press('j', { shift: true }))
  t.deepEqual(machine.bank.song, [0, 0, 1])
  controls.handle(press('u'))
  t.deepEqual(machine.bank.song, [0, 0, 1, 2])
  controls.handle(press('k', { shift: true, type: 'press' }))
  t.deepEqual(machine.bank.song, [0, 0, 1, 2])
  t.is(machine.getState().message, 'Press Shift+K again to clear the song')
  controls.handle(press('k', { shift: true, type: 'press' }))
  t.deepEqual(machine.bank.song, [])
  t.is(
    machine.getState().message,
    'Cleared the song · Backspace brings it back'
  )
  controls.handle(press('u'))
  t.deepEqual(machine.bank.song, [0, 0, 1, 2])
  controls.dispose()
})

test('the song holds at most 32 patterns', (t) => {
  const { machine } = setup()
  for (let count = 0; count < SONG_LENGTH + 3; count++) {
    machine.addToSong()
  }

  t.is(machine.bank.song.length, SONG_LENGTH)
  t.is(machine.getState().message, 'The song is full (32 patterns)')
})

test('song mode needs a song', (t) => {
  const { machine } = setup()
  machine.toggleSong()
  t.false(machine.getState().songMode)
  t.is(
    machine.getState().message,
    'The song is empty: J adds this pattern to it'
  )
  machine.removeFromSong()
  t.deepEqual(machine.bank.song, [])
})

// Playing it ---------------------------------------------------------------

test('the song plays its patterns in order, then from the top', (t) => {
  const { machine, output, time } = setup([0, 0, 1, 2])
  machine.selectPattern(2)
  machine.toggleSong()
  t.true(machine.getState().songMode)
  // It shows where the song starts.
  t.is(machine.bank.current, 0)
  machine.play()
  time.advance(2 * 6 - 0.5)
  t.deepEqual(drums(output), ['kick', 'kick', 'snare', 'clap', 'kick', 'kick'])
})

test('a short row repeats inside its own pattern of the song, and starts over with the next', (t) => {
  // Pattern 2's snare row is 3 steps long: a hit every 3 steps.
  const plain = songBank([0, 1])
  const bank = {
    ...plain,
    patterns: plain.patterns.with(
      1,
      setRowLength(plain.patterns[1]!, SNARE, 3)
    ),
  }
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock)
  const machine = new DrumMachine({
    output,
    bank,
    timers: time.timers,
    lookahead: 0.1,
    countIn: 0,
  })
  machine.toggleSong()
  machine.play()
  time.advance(2 * 3 - 0.5)
  const start = output.played.find((hit) => hit.id === 'kick')!.time
  const steps = output.played
    .filter((hit) => hit.id === 'snare')
    .map((hit) => Math.round((hit.time - start) / 0.125))
  // Steps 16 to 31 are pattern 2; the song is back on pattern 1 at 32.
  t.deepEqual(steps, [16, 19, 22, 25, 28, 31])
  t.deepEqual(
    chainHits(bank, [0, 1, 0])
      .map((hits, step) =>
        hits.some((hit) => hit.track === SNARE) ? step : -1
      )
      .filter((step) => step >= 0),
    [16, 19, 22, 25, 28, 31]
  )
})

test('the screen follows the song as each pattern is heard', (t) => {
  const { machine, time } = setup([0, 1, 1, 2])
  machine.toggleSong()
  machine.play()
  time.advance(0.5)
  t.is(machine.getState().songPosition, 0)
  t.is(machine.getState().playingPattern, 0)
  time.advance(2)
  t.is(machine.getState().songPosition, 1)
  t.is(machine.bank.current, 1)
  time.advance(2)
  t.is(machine.getState().songPosition, 2)
  t.is(machine.bank.current, 1)
  time.advance(2)
  t.is(machine.getState().songPosition, 3)
  t.is(machine.bank.current, 2)
  machine.stop()
  t.is(machine.getState().songPosition, undefined)
})

test('song mode turned on while playing starts the song when the pattern ends', (t) => {
  const { machine, output, time } = setup([1, 2])
  machine.selectPattern(0)
  machine.play()
  time.advance(1)
  machine.toggleSong()
  t.is(machine.getState().message, 'Song mode: 2 3, after this pattern')
  t.is(machine.getState().songPosition, undefined)
  time.advance(4.5)
  t.deepEqual(drums(output), ['kick', 'snare', 'clap'])
  t.is(machine.getState().songPosition, 1)
})

test('K again goes back to looping the pattern playing', (t) => {
  const { machine, output, time } = setup([0, 1])
  machine.toggleSong()
  machine.play()
  time.advance(2.5)
  machine.toggleSong()
  t.false(machine.getState().songMode)
  t.is(machine.getState().message, 'Song mode off: pattern 2 loops')
  time.advance(4)
  t.deepEqual(drums(output), ['kick', 'snare', 'snare', 'snare'])
})

test('picking a pattern leaves song mode and queues it', (t) => {
  const { machine, output, time } = setup([0, 1])
  machine.toggleSong()
  machine.play()
  time.advance(0.5)
  machine.selectPattern(2)
  t.false(machine.getState().songMode)
  t.is(machine.getState().message, 'Song mode off: pattern 3')
  time.advance(4)
  t.deepEqual(drums(output), ['kick', 'clap', 'clap'])
})

test('a stopped song starts again from the top', (t) => {
  const { machine, output, time } = setup([1, 2])
  machine.toggleSong()
  machine.play()
  time.advance(2.5)
  machine.stop()
  machine.play()
  time.advance(0.5)
  t.deepEqual(drums(output), ['snare', 'clap', 'snare'])
})

test('hits recorded while the song plays go into the pattern heard', (t) => {
  const { machine, time } = setup([0, 1])
  machine.toggleSong()
  machine.toggleRecord()
  // Step 4 of the second pattern in the song.
  time.advance(2.03 + 4 * 0.125)
  machine.padDown(RIM)
  t.is(getStep(machine.bank.patterns[1]!, RIM, 4), 2)
  t.is(getStep(machine.bank.patterns[0]!, RIM, 4), 0)
})

test('a hit just before the next pattern of the song lands on its first step', (t) => {
  const { machine, time } = setup([0, 2])
  machine.toggleSong()
  machine.toggleRecord()
  // A little before the clap pattern starts, at 2.03 s.
  time.advance(2.03 - 0.03)
  machine.padDown(RIM)
  t.is(getStep(machine.bank.patterns[2]!, RIM, 0), 2)
  t.is(getStep(machine.bank.patterns[0]!, RIM, 0), 0)
})

test('emptying the song while it plays loops the pattern playing', (t) => {
  const { machine, output, time } = setup([0, 1])
  machine.toggleSong()
  machine.play()
  time.advance(0.5)
  machine.clearSong()
  time.advance(4)
  t.deepEqual(drums(output), ['kick', 'kick', 'kick'])
})

test('shortening the song past the pattern playing goes back to the top when it ends', (t) => {
  const { machine, output, time } = setup([0, 1, 2])
  const controls = new Controls({ machine })
  machine.toggleSong()
  machine.play()
  time.advance(4.5)
  t.is(machine.getState().songPosition, 2)
  controls.handle(press('j', { shift: true }))
  t.deepEqual(machine.bank.song, [0, 1])
  // The clap pattern is no longer in the song: nothing is marked.
  t.is(machine.getState().songPosition, undefined)
  time.advance(1)
  t.is(machine.getState().songPosition, undefined)
  time.advance(1)
  t.deepEqual(drums(output), ['kick', 'snare', 'clap', 'kick'])
  t.is(machine.getState().songPosition, 0)
})

test('undo that shortens the song while it plays goes back to the top too', (t) => {
  const { machine, output, time } = setup([0, 1, 2])
  machine.toggleSong()
  machine.play()
  time.advance(4.5)
  machine.addToSong()
  t.deepEqual(machine.bank.song, [0, 1, 2, 2])
  time.advance(2)
  t.is(machine.getState().songPosition, 3)
  machine.undo()
  t.deepEqual(machine.bank.song, [0, 1, 2])
  t.is(machine.getState().songPosition, undefined)
  time.advance(2)
  t.deepEqual(drums(output), ['kick', 'snare', 'clap', 'clap', 'kick'])
  t.is(machine.getState().songPosition, 0)
})

// Exporting it -------------------------------------------------------------

test('a song exports its patterns one after another, loops times through', (t) => {
  const bank = songBank([0, 0, 1, 2])
  t.deepEqual(songChain(bank, 2), [0, 0, 1, 2, 0, 0, 1, 2])
  t.deepEqual(repeatPattern(1, 3), [1, 1, 1])
  const steps = chainHits(bank, songChain(bank))
  t.is(steps.length, 64)
  t.deepEqual(
    [0, 16, 32, 48].map((step) => steps[step]!.map((hit) => hit.track)),
    [[KICK], [KICK], [SNARE], [CLAP]]
  )
  // One pattern is a chain of itself.
  t.deepEqual(exportedHits(bank, 1, 2), chainHits(bank, [1, 1]))

  const midi = readMidi(chainToMidi(bank, songChain(bank)))
  const bar = 4 * DEFAULT_TICKS_PER_BEAT
  t.deepEqual(
    midi.notes.map((note) => [note.tick, note.note]),
    [
      [0, PADS[KICK]!.midi],
      [bar, PADS[KICK]!.midi],
      [2 * bar, PADS[SNARE]!.midi],
      [3 * bar, PADS[CLAP]!.midi],
    ]
  )
  t.is(midi.name, 'tDrums song')
})

test('a song renders as long as its patterns together', (t) => {
  const bank = songBank([0, 1])
  const sounds = kitSounds(KITS[0]!)
  const song = renderChain(bank, sounds, songChain(bank))
  const one = renderPattern(bank, sounds, 0)
  // Two bars at 120 BPM, plus the last hit's tail.
  t.true(song.length >= 2 * 2 * 44_100 * 2)
  t.true(song.length > one.length)
  t.deepEqual(renderChain(bank, sounds, [0]), one)
})

const bin = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'bin.js'
)

test('tdrums export --song writes the song, and says so when there is none', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-song-cli-'))
  const bankFile = path.join(folder, 'bank.json')
  saveBank(bankFile, songBank([0, 1, 2]))
  const file = path.join(folder, 'song.mid')
  const result = spawnSync(
    process.execPath,
    [bin, 'export', file, '--song', '--bank', bankFile],
    { encoding: 'utf8' }
  )
  t.is(result.status, 0, result.stderr)
  t.regex(result.stdout, /Wrote the song \(1 2 3\) to/v)
  t.is(readMidi(fs.readFileSync(file)).notes.length, 3)

  saveBank(bankFile, songBank())
  const empty = spawnSync(
    process.execPath,
    [
      bin,
      'export',
      path.join(folder, 'none.wav'),
      '--song',
      '--bank',
      bankFile,
    ],
    { encoding: 'utf8' }
  )
  t.is(empty.status, 1)
  t.regex(empty.stderr, /The song is empty/v)
  fs.rmSync(folder, { recursive: true, force: true })
})

test('tdrums export --song plays a pad its own sample', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-song-pad-'))
  t.teardown(() => {
    fs.rmSync(folder, { recursive: true, force: true })
  })
  const sample = path.join(folder, 'kick.wav')
  fs.writeFileSync(
    sample,
    encodeWav(new Float32Array(441).fill(0.5), SYNTH_RATE, 1)
  )
  const plain = songBank([0, 1])
  const exported = (bank: Bank, name: string) => {
    const bankFile = path.join(folder, `${name}.json`)
    saveBank(bankFile, bank)
    const file = path.join(folder, `${name}.wav`)
    const result = spawnSync(
      process.execPath,
      [bin, 'export', file, '--song', '--bank', bankFile],
      { encoding: 'utf8' }
    )
    t.is(result.status, 0, result.stderr)
    return fs.readFileSync(file)
  }

  const withSample = exported(
    {
      ...plain,
      pads: { ...plain.pads, kick: { ...plain.pads.kick, sample } },
    },
    'sample'
  )
  const kit = exported(plain, 'kit')
  t.is(withSample.length, kit.length)
  t.notDeepEqual(withSample, kit)
})

// On screen ----------------------------------------------------------------

test('the song strip keeps the pattern playing in sight', (t) => {
  t.deepEqual(songWindow(4, 2, 10), { start: 0, end: 4 })
  t.deepEqual(songWindow(32, 0, 10), { start: 0, end: 10 })
  t.deepEqual(songWindow(32, 20, 10), { start: 15, end: 25 })
  t.deepEqual(songWindow(32, 31, 10), { start: 22, end: 32 })
  t.deepEqual(songWindow(32, undefined, 10), { start: 0, end: 10 })
})

test('the strip shows the song, and how to play it', (t) => {
  const off = render(
    <SongStrip
      song={[0, 0, 1, 2]}
      songMode={false}
      position={undefined}
      width={60}
    />
  )
  t.is(off.lastFrame(), 'Song 1 1 2 3  K plays it')
  off.unmount()
  const long = render(
    <SongStrip
      songMode
      song={Array.from({ length: 32 }, (_, index) => index % 8)}
      position={20}
      width={30}
    />
  )
  const frame = long.lastFrame() ?? ''
  t.true(frame.length <= 30, `${frame.length} columns`)
  t.regex(frame, /^Song … .* …$/v)
  t.true(frame.includes('5'))
  long.unmount()
})

test('the strip sits under the pattern line, or beside the screen names when short', async (t) => {
  const { machine } = setup([0, 0, 1, 2])
  const app = render(
    <App machine={machine} outputName="test" outputKind="silent" />
  )
  await delay(20)
  // 24 rows: no gap under the pattern line.
  let lines = (app.lastFrame() ?? '').split('\n')
  const views = lines.findIndex((line) => line.includes('Pads  Steps'))
  t.regex(
    lines[views]!,
    /Pads {2}Steps {2}Sounds {3}Song 1 1 2 3 {2}K plays it/v
  )
  // 30 rows: in the gap.
  Object.assign(app.stdout, { rows: 30 })
  app.stdout.emit('resize')
  await delay(20)
  lines = (app.lastFrame() ?? '').split('\n')
  const pattern = lines.findIndex((line) => line.includes('Pattern '))
  t.regex(lines[pattern + 1]!, /^ Song 1 1 2 3 {2}K plays it/v)
  t.regex(lines[pattern + 2]!, /Pads {2}Steps/v)
  app.stdin.write('k')
  await delay(20)
  const frame = app.lastFrame() ?? ''
  t.regex(frame, /■ stopped {2}120 BPM {2}song/v)
  t.regex(frame, /^ Song 1 1 2 3$/mv)
  t.false(frame.includes('K plays it'))
  app.unmount()
})

test('without a song the screen is as it was', async (t) => {
  const { machine } = setup()
  const app = render(
    <App machine={machine} outputName="test" outputKind="silent" />
  )
  await delay(20)
  t.false((app.lastFrame() ?? '').includes('Song'))
  app.unmount()
})

test('the help and --help list the song keys', (t) => {
  const { pages } = helpLayout({ width: 98, height: 26, mode: 'native' })
  const keys = new Set(
    pages
      .flat()
      .flat()
      .map((line) => (line.kind === 'key' ? line.keys.trim() : ''))
  )
  t.true(keys.has('J  Shift+J'))
  t.true(keys.has('K  Shift+K'))
  const help = spawnSync(process.execPath, [bin, '--help'], {
    encoding: 'utf8',
  })
  t.regex(help.stdout, /J {2}Shift\+J {7}song: add \/ drop last/v)
  t.regex(help.stdout, /--song/v)
})

test('songs read as the screen numbers patterns', (t) => {
  t.is(songText([0, 0, 1, 7]), '1 1 2 8')
})

test('any other key calls off the question about clearing the song', (t) => {
  const { machine } = setup([0, 1])
  const controls = new Controls({ machine })
  controls.handle(press('k', { shift: true, type: 'press' }))
  t.is(machine.getState().message, 'Press Shift+K again to clear the song')
  controls.handle(press('b'))
  t.is(machine.getState().message, 'Click on')
  controls.handle(press('k', { shift: true, type: 'press' }))
  t.deepEqual(machine.bank.song, [0, 1])
  controls.handle(press('k', { shift: true, type: 'press' }))
  t.deepEqual(machine.bank.song, [])
  controls.dispose()
})
