import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import type { KeyPress } from '@gfargo/tsoundkit/keys'
import { createBank, loadBank, saveBank, type Bank } from '../bank.js'
import { PADS } from '../drums/pads.js'
import { exportedHits, patternToMidi } from '../export.js'
import { hitsAt } from '../hits.js'
import { DrumMachine } from '../machine.js'
import {
  clearPattern,
  clearTrack,
  extendPattern,
  fillEuclidean,
  getChance,
  getRatchet,
  getStep,
  hitCount,
  isEmpty,
  parsePattern,
  pasteTrack,
  patternFromText,
  rowLength,
  rowStep,
  setChance,
  setLength,
  setRatchet,
  setRowLength,
  shiftTrack,
} from '../sequencer/pattern.js'
import { Controls } from '../ui/controls.js'
import Grid, { rowText, stepGlyph } from '../ui/grid.js'
import { helpSections } from '../ui/help.js'
import { APP_KEYS } from '../ui/keys.js'
import { padRowText } from '../ui/pads.js'
import { FakeTime, RecordingOutput } from './helpers.js'
import { readMidi } from './midi-reader.js'

const KICK = PADS.findIndex((pad) => pad.id === 'kick')
const HAT = PADS.findIndex((pad) => pad.id === 'closedHat')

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

const withPattern = (bank: Bank, pattern = bank.patterns[0]!): Bank => ({
  ...bank,
  current: 0,
  patterns: bank.patterns.with(0, pattern),
})

/**
Which tracks play on each step, as text: `k` kick, `h` hat.
*/
const played = (bank: Bank, steps: number) =>
  Array.from({ length: steps }, (_, step) => {
    const tracks = new Set(hitsAt(bank, 0, step).map((hit) => hit.track))
    const text = (tracks.has(KICK) ? 'k' : '') + (tracks.has(HAT) ? 'h' : '')
    return text === '' ? '.' : text
  }).join(' ')

test('a row has the pattern length until it gets its own', (t) => {
  let pattern = patternFromText(2, { 0: 'x..x x...' }, 8)
  t.is(rowLength(pattern, 0), 8)
  t.is(pattern.rowLength, undefined)
  pattern = setRowLength(pattern, 0, 3)
  t.is(rowLength(pattern, 0), 3)
  t.is(rowLength(pattern, 1), 8)
  t.deepEqual(pattern.rowLength, [3, undefined])
  // Each pattern step plays the row's own step, starting again with the
  // pattern.
  t.deepEqual(
    Array.from({ length: 8 }, (_, step) => rowStep(pattern, 0, step)),
    [0, 1, 2, 0, 1, 2, 0, 1]
  )
  // Held to 1 up to the pattern's length; the pattern's length is no length
  // of its own, and no change is no change.
  t.is(rowLength(setRowLength(pattern, 0, 0), 0), 1)
  t.is(setRowLength(pattern, 0, 8).rowLength, undefined)
  t.is(setRowLength(pattern, 0, 99).rowLength, undefined)
  t.is(setRowLength(pattern, 0, 3), pattern)
  t.is(setRowLength(pattern, 5, 3), pattern)
})

test('a short row keeps its length as the pattern changes', (t) => {
  const pattern = setRowLength(
    patternFromText(1, { 0: 'x.x. ....' }, 16),
    0,
    12
  )
  // Shorter than the row, the pattern's length wins; back again, the row
  // has its own length again.
  const short = setLength(pattern, 8)
  t.is(rowLength(short, 0), 8)
  t.is(rowLength(setLength(short, 16), 0), 12)
  // Lengthening keeps the row's length, and it keeps repeating.
  const long = extendPattern(pattern, 32)
  t.is(rowLength(long, 0), 12)
  t.is(rowStep(long, 0, 30), 6)
  // Clearing leaves the lengths, as it leaves the pattern's.
  t.is(rowLength(clearPattern(pattern), 0), 12)
  t.is(rowLength(clearTrack(pattern, 0), 0), 12)
})

test('shortening a pattern, then lengthening it, leaves a longer row its own steps', (t) => {
  let pattern = patternFromText(
    PADS.length,
    { [KICK]: 'x...x...x...x...', [HAT]: 'x..x..x...x.' },
    16
  )
  pattern = setRatchet(setChance(pattern, HAT, 10, 50), HAT, 10, 2)
  pattern = setRowLength(pattern, HAT, 12)
  const back = extendPattern(extendPattern(pattern, 8), 16)
  t.is(rowLength(back, HAT), 12)
  t.is(rowText(back, HAT), rowText(pattern, HAT))
  t.is(getChance(back, HAT, 10), 50)
  t.is(getRatchet(back, HAT, 10), 2)
  // A row without its own length still repeats what was heard.
  t.is(rowText(back, KICK), rowText(pattern, KICK))
})

test('L after Shift+L gives a short row back as it was', (t) => {
  let pattern = patternFromText(PADS.length, { [HAT]: 'x..x..x...x.' }, 16)
  pattern = setRowLength(pattern, HAT, 12)
  const machine = new DrumMachine({
    output: new RecordingOutput(new FakeTime().clock),
    bank: withPattern(createBank(), pattern),
    countIn: 0,
  })
  const controls = new Controls({ machine })
  controls.handle(press('l', { shift: true }))
  controls.handle(press('l', { shift: true }))
  t.is(machine.currentPattern.length, 8)
  controls.handle(press('l'))
  controls.handle(press('l'))
  t.is(machine.currentPattern.length, 16)
  const before = withPattern(createBank(), pattern)
  const after = withPattern(createBank(), machine.currentPattern)
  t.is(played(after, 16), played(before, 16))
})

test('a short row repeats inside the pattern as it plays', (t) => {
  let pattern = patternFromText(
    PADS.length,
    { [KICK]: 'x... x... x... x...', [HAT]: 'x.x' },
    16
  )
  pattern = setRowLength(pattern, HAT, 3)
  const bank = withPattern(createBank(), pattern)
  t.is(played(bank, 16), 'kh . h h k h h . kh h . h kh . h h')
  // Steps past the end are hidden, not deleted.
  t.is(getStep(pattern, HAT, 3), 0)
  t.is(hitCount(pattern, HAT), 2)
  t.false(isEmpty(pattern))
  const hidden = setRowLength(
    patternFromText(PADS.length, { [HAT]: '....x' }, 8),
    HAT,
    4
  )
  t.true(isEmpty(hidden))
})

test('chances and ratchets repeat with the row', (t) => {
  let pattern = patternFromText(PADS.length, { [HAT]: 'xx' }, 8)
  pattern = setRatchet(setChance(pattern, HAT, 1, 25), HAT, 0, 3)
  pattern = setRowLength(pattern, HAT, 2)
  const bank = withPattern(createBank(), pattern)
  const hat = (step: number, random: number) =>
    hitsAt(bank, 0, step, () => random).find((hit) => hit.track === HAT)
  t.is(hat(6, 0.9)!.ratchet, 3)
  t.is(hat(7, 0.9), undefined)
  t.not(hat(7, 0.1), undefined)
})

test('exports play short rows as they repeat', (t) => {
  let pattern = patternFromText(
    PADS.length,
    { [KICK]: 'x...x...', [HAT]: 'xx.' },
    8
  )
  pattern = setRowLength(pattern, HAT, 3)
  const bank = withPattern({ ...createBank(), tempo: 120 }, pattern)
  const hats = exportedHits(bank, 0, 2)
    .map((hits, step) => (hits.some((hit) => hit.track === HAT) ? step : -1))
    .filter((step) => step >= 0)
  // Each loop: 0, 1, 3, 4, 6, 7, then the row starts again with the loop.
  t.deepEqual(hats, [0, 1, 3, 4, 6, 7, 8, 9, 11, 12, 14, 15])
  const midi = readMidi(patternToMidi(bank, 0, 2))
  const hatTicks = midi.notes
    .filter((note) => note.note === PADS[HAT]!.midi)
    .map((note) => note.tick / 24)
  t.deepEqual(hatTicks, hats)
})

test('row tools work within the row length', (t) => {
  let pattern = patternFromText(1, { 0: 'x.x. ...x' }, 8)
  pattern = setRowLength(pattern, 0, 4)
  // Shifting wraps round the row's 4 steps and leaves the hidden ones.
  const shifted = shiftTrack(pattern, 0, 1)
  t.is(rowText(shifted, 0, 0, 4), '·· ▓▓ ·· ▓▓')
  t.is(getStep(shifted, 0, 7), 2)
  t.is(rowText(shiftTrack(pattern, 0, -1), 0, 0, 4), '·· ▓▓ ·· ▓▓')
  t.is(shiftTrack(pattern, 0, 4), pattern)
  // Spreading fills the row's 4 steps.
  const spread = fillEuclidean(pattern, 0, 1)
  t.is(rowText(spread, 0, 0, 4), '▓▓ ·· ·· ··')
  t.is(getStep(spread, 0, 7), 2)
  // A pasted short row brings its length; a whole row runs the pattern.
  const copied = {
    steps: [2, 0, 3] as const,
    chance: [100, 100, 50] as const,
    ratchet: [1, 1, 2],
    rowLength: 3,
  }
  const pasted = pasteTrack(patternFromText(1, {}, 8), 0, copied)
  t.is(rowLength(pasted, 0), 3)
  t.is(getChance(pasted, 0, 2), 50)
  t.is(getRatchet(pasted, 0, 2), 2)
  t.is(pasteTrack(pattern, 0, [2, 0]).rowLength, undefined)
})

test('banks saved before row lengths load with whole rows, and lengths save and load', (t) => {
  const old = parsePattern({ length: 16, tracks: [[2, 0, 3]] }, 2)
  t.is(old.rowLength, undefined)
  t.is(rowLength(old, 0), 16)
  // Bad lengths are read as whole rows; a length longer than the pattern is
  // kept for when the pattern grows.
  const repaired = parsePattern(
    { length: 8, tracks: [], rowLength: [3, 'x', 0, 12, 64, 2.5] },
    6
  )
  t.deepEqual(repaired.rowLength, [
    3,
    undefined,
    undefined,
    12,
    undefined,
    undefined,
  ])
  t.is(rowLength(repaired, 3), 8)

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-test-'))
  const file = path.join(directory, 'bank.json')
  const pattern = setRowLength(createBank().patterns[0]!, HAT, 12)
  const bank = withPattern(createBank(), pattern)
  saveBank(file, bank)
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as {
    patterns: Array<{ rowLength?: unknown[] }>
  }
  t.deepEqual(
    saved.patterns[0]!.rowLength,
    Array.from({ length: HAT + 1 }, (_, track) => (track === HAT ? 12 : null))
  )
  // Patterns without short rows save no more than before.
  t.false(Object.hasOwn(saved.patterns[1]!, 'rowLength'))
  t.deepEqual(loadBank(file).bank.patterns[0], pattern)
  fs.rmSync(directory, { recursive: true, force: true })
})

test('| ends the row on the cursor, and again goes back to the whole pattern', (t) => {
  const time = new FakeTime()
  const machine = new DrumMachine({
    output: new RecordingOutput(time.clock),
    bank: withPattern(
      createBank(),
      patternFromText(PADS.length, { [HAT]: 'x.x.x.x.x.x.x.x.' }, 16)
    ),
    timers: time.timers,
    countIn: 0,
  })
  const controls = new Controls({ machine, initialView: 'pads' })
  const bar = press('\\', { shift: true })
  // On the Pads screen it goes to the Steps screen first, where the cursor
  // shows, and ends the row there: on its first step.
  controls.handle(bar)
  t.is(controls.getState().view, 'steps')
  t.is(machine.currentPattern.rowLength?.[0], 1)
  machine.undo()
  t.is(machine.currentPattern.rowLength, undefined)
  for (let move = 0; move < HAT; move++) {
    controls.handle(named('down'))
  }

  t.is(controls.getState().cursor.track, HAT)
  for (let move = 0; move < 11; move++) {
    controls.handle(named('right'))
  }

  controls.handle(bar)
  t.is(rowLength(machine.currentPattern, HAT), 12)
  t.is(machine.getState().message, 'Hat row: 12 steps, repeating inside 16')
  // Editing past the end changes the step the row repeats there; the
  // hidden step stays as it was.
  t.is(getStep(machine.currentPattern, HAT, 0), 2)
  controls.handle(named('right'))
  controls.handle(press('.'))
  t.is(getStep(machine.currentPattern, HAT, 0), 0)
  t.is(getStep(machine.currentPattern, HAT, 12), 2)
  controls.handle(press('u'))
  controls.handle(named('left'))
  // Again on the row's last step: the whole pattern.
  controls.handle(bar)
  t.is(machine.currentPattern.rowLength, undefined)
  t.is(machine.getState().message, 'Hat row: the whole pattern (16 steps)')
  controls.handle(press('u'))
  t.is(rowLength(machine.currentPattern, HAT), 12)
  // Plain \ still clears the row, and the row keeps its length.
  controls.handle(press('\\', { type: 'press' }))
  controls.handle(press('\\', { type: 'press' }))
  t.is(getStep(machine.currentPattern, HAT, 0), 0)
  t.is(rowLength(machine.currentPattern, HAT), 12)

  // Copying a short row and pasting it brings its length.
  controls.handle(press('p', { shift: true }))
  controls.handle(named('up'))
  controls.handle(press('p'))
  t.is(rowLength(machine.currentPattern, HAT - 1), 12)

  // The key is in the help and on no other key.
  t.deepEqual(APP_KEYS['rowEnd']!.keys, [{ char: '\\', shift: true }])
  t.true(helpSections().some(([, rows]) => rows.some(([key]) => key === '|')))
  machine.dispose()
})

test('recorded hits past a short row land on the step it repeats', (t) => {
  const shortHats = setRowLength(patternFromText(PADS.length, {}, 8), HAT, 3)
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock)
  const machine = new DrumMachine({
    output,
    bank: withPattern({ ...createBank(), tempo: 120 }, shortHats),
    timers: time.timers,
    lookahead: 0.1,
    countIn: 0,
  })
  machine.toggleRecord()
  // The loop starts 30 ms after play; step 4 is at 0.53 s, the row's step 1.
  time.advance(0.52)
  machine.padDown(HAT)
  t.is(getStep(machine.currentPattern, HAT, 1), 2)
  t.is(getStep(machine.currentPattern, HAT, 4), 0)
  machine.dispose()
})

test('the grid dims steps past a short row, showing what repeats there', (t) => {
  let pattern = patternFromText(1, { 0: 'x.o' }, 8)
  pattern = setRowLength(pattern, 0, 3)
  t.is(rowText(pattern, 0), '▓▓ ·· ░░ ▓▓    ░░ ▓▓   ')
  t.is(stepGlyph(pattern, 0, 4, { cursor: true }), '··')
  t.is(stepGlyph(pattern, 0, 4, { narrow: true }), ' ')
  t.is(padRowText(pattern, 0, 0, 8), '▓·░▓  ░▓ ')

  const bank = createBank()
  const draw = (playhead: number | undefined) =>
    render(
      <Grid
        pattern={setRowLength(
          patternFromText(PADS.length, { [HAT]: 'x.o' }, 8),
          HAT,
          3
        )}
        cursor={undefined}
        playhead={playhead}
        active={new Set()}
        settings={bank.pads}
        firstStep={0}
        steps={16}
      />
    )
  const { lastFrame, unmount } = draw(5)
  const hatLine = lastFrame()!
    .split('\n')
    .find((line) => line.includes(' Hat '))
  t.true(hatLine?.includes('▓▓ ·· ░░ ▓▓│   ░░ ▓▓'), String(hatLine))
  unmount()
})
