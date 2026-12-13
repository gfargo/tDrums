import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import type { KeyPress } from '@gfargo/tsoundkit/keys'
import { createBank, loadBank, saveBank, type Bank } from '../bank.js'
import { PADS } from '../drums/pads.js'
import { kitSounds } from '../drums/sounds.js'
import { KITS } from '../drums/kits.js'
import {
  exportedHits,
  patternToMidi,
  patternToWav,
  renderPattern,
} from '../export.js'
import { hitsAt } from '../hits.js'
import { DrumMachine } from '../machine.js'
import {
  clearTrack,
  createPattern,
  cycleChance,
  cycleRatchet,
  extendPattern,
  fillEuclidean,
  getChance,
  getRatchet,
  getRow,
  getStep,
  parsePattern,
  pasteTrack,
  patternFromText,
  setChance,
  setRatchet,
  setStep,
  shiftTrack,
  toggleStep,
} from '../sequencer/pattern.js'
import { Controls } from '../ui/controls.js'
import Grid, { stepGlyph } from '../ui/grid.js'
import { HELP_SECTIONS } from '../ui/help.js'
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

const withPattern = (bank: Bank, pattern = bank.patterns[0]!): Bank => ({
  ...bank,
  current: 0,
  patterns: bank.patterns.with(0, pattern),
})

test('steps keep a chance and a ratchet, and forget them when switched off', (t) => {
  let pattern = patternFromText(2, { 0: 'x...' })
  t.is(getChance(pattern, 0, 0), 100)
  t.is(getRatchet(pattern, 0, 0), 1)
  t.is(pattern.chance, undefined)
  pattern = setChance(pattern, 0, 0, 50)
  pattern = setRatchet(pattern, 0, 0, 3)
  t.is(getChance(pattern, 0, 0), 50)
  t.is(getRatchet(pattern, 0, 0), 3)
  // Out of range ratchets are held to 1 to 4, and no change is no change.
  t.is(getRatchet(setRatchet(pattern, 0, 0, 9), 0, 0), 4)
  t.is(setChance(pattern, 0, 0, 50), pattern)
  // A louder hit keeps them; switching the step off drops them.
  t.is(getChance(setStep(pattern, 0, 0, 3), 0, 0), 50)
  const off = toggleStep(pattern, 0, 0)
  t.is(getChance(off, 0, 0), 100)
  t.is(getRatchet(off, 0, 0), 1)
  t.is(off.chance, undefined)
  t.is(off.ratchet, undefined)
})

test('chance and ratchet cycle round, switching an off step on', (t) => {
  let pattern = createPattern(1, 8)
  pattern = cycleChance(pattern, 0, 2)
  t.is(getStep(pattern, 0, 2), 2)
  t.is(getChance(pattern, 0, 2), 75)
  pattern = cycleChance(pattern, 0, 2)
  pattern = cycleChance(pattern, 0, 2)
  t.is(getChance(pattern, 0, 2), 25)
  pattern = cycleChance(pattern, 0, 2)
  t.is(getChance(pattern, 0, 2), 100)
  t.is(getChance(cycleChance(pattern, 0, 2, -1), 0, 2), 25)
  pattern = cycleRatchet(pattern, 0, 5)
  t.is(getStep(pattern, 0, 5), 2)
  t.is(getRatchet(pattern, 0, 5), 2)
  t.is(getRatchet(cycleRatchet(pattern, 0, 5, -1), 0, 5), 1)
  pattern = cycleRatchet(cycleRatchet(cycleRatchet(pattern, 0, 5), 0, 5), 0, 5)
  t.is(getRatchet(pattern, 0, 5), 1)
})

test('clearing a row and lengthening a pattern carry chances along', (t) => {
  let pattern = patternFromText(2, { 0: 'x...', 1: 'x...' })
  pattern = setChance(pattern, 0, 0, 25)
  pattern = setRatchet(pattern, 1, 0, 2)
  const longer = extendPattern(pattern, 8)
  t.is(getChance(longer, 0, 4), 25)
  t.is(getRatchet(longer, 1, 4), 2)
  const cleared = clearTrack(pattern, 0)
  t.is(getChance(cleared, 0, 0), 100)
  t.is(cleared.chance, undefined)
  t.is(getRatchet(cleared, 1, 0), 2)
})

test('shifting a row moves chances and ratchets with their steps', (t) => {
  let pattern = patternFromText(2, { 0: 'x.x.....', 1: 'x...' })
  pattern = setChance(pattern, 0, 0, 50)
  pattern = setRatchet(pattern, 0, 2, 3)
  pattern = setRatchet(pattern, 1, 0, 2)
  const right = shiftTrack(pattern, 0, 1)
  t.is(getChance(right, 0, 0), 100)
  t.is(getChance(right, 0, 1), 50)
  t.is(getRatchet(right, 0, 2), 1)
  t.is(getRatchet(right, 0, 3), 3)
  // Round the end of the pattern, and other rows stay put.
  const left = shiftTrack(pattern, 0, -1)
  t.is(getChance(left, 0, 7), 50)
  t.is(getRatchet(left, 0, 1), 3)
  t.is(getRatchet(left, 1, 0), 2)
  t.deepEqual(shiftTrack(left, 0, 1), pattern)
})

test('a pasted row brings its chances and ratchets', (t) => {
  let source = patternFromText(2, { 0: 'x.x.' })
  source = setChance(source, 0, 0, 25)
  source = setRatchet(source, 0, 2, 4)
  const copied = getRow(source, 0, 4)
  t.deepEqual(copied.chance, [25, 100, 100, 100])
  let target = patternFromText(2, { 1: 'xxxxxxxx' })
  target = setChance(target, 1, 1, 75)
  target = setRatchet(target, 1, 3, 2)
  const pasted = pasteTrack(target, 1, copied)
  t.is(getChance(pasted, 1, 0), 25)
  t.is(getChance(pasted, 1, 4), 25)
  t.is(getChance(pasted, 1, 1), 100)
  t.is(getRatchet(pasted, 1, 2), 4)
  t.is(getRatchet(pasted, 1, 6), 4)
  t.is(getRatchet(pasted, 1, 3), 1)
  t.is(pasteTrack(pasted, 1, copied), pasted)
  // Plain levels paste plain steps.
  const plain = pasteTrack(pasted, 1, [2, 0])
  t.is(plain.chance, undefined)
  t.is(plain.ratchet, undefined)
})

test('a Euclidean fill writes plain steps', (t) => {
  let pattern = patternFromText(1, { 0: 'x.x.x...' })
  pattern = setChance(pattern, 0, 0, 50)
  pattern = setRatchet(pattern, 0, 2, 3)
  pattern = setChance(setStep(pattern, 0, 12, 2), 0, 12, 25)
  const filled = fillEuclidean(pattern, 0, 3)
  t.is(getChance(filled, 0, 0), 100)
  t.is(getRatchet(filled, 0, 2), 1)
  // Steps past the pattern's length keep theirs.
  t.is(getChance(filled, 0, 12), 25)
  t.is(filled.ratchet, undefined)
})

test('P and Shift+P copy chances and ratchets, < and > move them', (t) => {
  const time = new FakeTime()
  const machine = new DrumMachine({
    output: new RecordingOutput(time.clock),
    bank: createBank(),
    timers: time.timers,
    countIn: 0,
  })
  const controls = new Controls({ machine, initialView: 'steps' })
  controls.handle(press(';'))
  controls.handle(press("'"))
  controls.handle(press('p', { shift: true }))
  controls.handle(press('', { name: 'down' }))
  const { track } = controls.getState().cursor
  t.not(track, KICK)
  controls.handle(press('p'))
  t.is(getChance(machine.currentPattern, track, 0), 75)
  t.is(getRatchet(machine.currentPattern, track, 0), 2)
  const level = getStep(machine.currentPattern, track, 0)
  t.is(level, getStep(machine.currentPattern, KICK, 0))
  controls.handle(press('.', { shift: true }))
  t.is(getStep(machine.currentPattern, track, 1), level)
  t.is(getChance(machine.currentPattern, track, 1), 75)
  t.is(getRatchet(machine.currentPattern, track, 1), 2)
  t.is(getChance(machine.currentPattern, track, 0), 100)
  controls.handle(press('h'))
  t.is(getChance(machine.currentPattern, track, 0), 100)
  t.is(getRatchet(machine.currentPattern, track, 1), 1)
  controls.handle(press('u'))
  controls.handle(press('u'))
  t.is(getChance(machine.currentPattern, track, 0), 75)
  machine.dispose()
})

test('banks saved before chances still load, and chances save and load', (t) => {
  // An older bank's pattern: steps only.
  const old = parsePattern({ length: 4, tracks: [[2, 0, 3]] }, 2)
  t.is(getStep(old, 0, 2), 3)
  t.is(old.chance, undefined)
  t.is(old.ratchet, undefined)
  // Bad values are repaired, and a step that's off keeps neither.
  const repaired = parsePattern(
    {
      length: 4,
      tracks: [[2, 0, 2]],
      chance: [[50, 75, 33]],
      ratchet: [[9, 2, 'x']],
    },
    2
  )
  t.is(getChance(repaired, 0, 0), 50)
  t.is(getRatchet(repaired, 0, 0), 4)
  t.is(getChance(repaired, 0, 1), 100)
  t.is(getRatchet(repaired, 0, 1), 1)
  t.is(getChance(repaired, 0, 2), 100)
  t.is(getRatchet(repaired, 0, 2), 1)

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-test-'))
  const file = path.join(directory, 'bank.json')
  let pattern = createBank().patterns[0]!
  pattern = setRatchet(setChance(pattern, KICK, 0, 75), KICK, 0, 3)
  const bank = withPattern(createBank(), pattern)
  saveBank(file, bank)
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as {
    patterns: Array<{ chance?: number[][]; ratchet?: number[][] }>
  }
  t.deepEqual(saved.patterns[0]!.chance![KICK], [75])
  t.deepEqual(saved.patterns[0]!.ratchet![KICK], [3])
  // Patterns that don't use them save no more than before.
  t.false(Object.hasOwn(saved.patterns[1]!, 'chance'))
  const loaded = loadBank(file).bank
  t.deepEqual(loaded.patterns[0], pattern)
  fs.rmSync(directory, { recursive: true, force: true })
})

test('a step plays as often as its chance says, with its ratchet', (t) => {
  let pattern = patternFromText(PADS.length, { [KICK]: 'x', [HAT]: 'x' }, 4)
  pattern = setChance(pattern, KICK, 0, 25)
  pattern = setRatchet(pattern, HAT, 0, 3)
  const bank = withPattern(createBank(), pattern)
  const kicks = (value: number) =>
    hitsAt(bank, 0, 0, () => value).filter((hit) => hit.track === KICK).length
  t.is(kicks(0.1), 1)
  t.is(kicks(0.3), 0)
  const hat = hitsAt(bank, 0, 0, () => 0).find((hit) => hit.track === HAT)!
  t.is(hat.ratchet, 3)
  let played = 0
  for (let index = 0; index < 1000; index++) {
    played += hitsAt(bank, 0, 0).some((hit) => hit.track === KICK) ? 1 : 0
  }

  t.true(played > 150 && played < 350, `played ${played} of 1000`)
})

test('playing a ratchet spreads its hits over the step', (t) => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock)
  let pattern = patternFromText(PADS.length, { [HAT]: 'x...x...' }, 8)
  pattern = setRatchet(pattern, HAT, 0, 4)
  pattern = setChance(pattern, HAT, 4, 50)
  const machine = new DrumMachine({
    output,
    bank: withPattern({ ...createBank(), tempo: 120 }, pattern),
    timers: time.timers,
    lookahead: 0.1,
    countIn: 0,
    // Only the first draw comes up.
    random: (() => {
      let draws = 0
      return () => (draws++ === 0 ? 0 : 0.99)
    })(),
  })
  machine.play()
  time.advance(1.9)
  machine.stop()
  const hats = output.played
    .filter((hit) => hit.id === 'closedHat')
    .map((hit) => hit.time)
  const start = hats[0]!
  // Four hits a quarter of the 125 ms step apart; then the 50% step plays
  // once, then the next loop's ratchet. The second loop's 50% step doesn't
  // come up.
  const quarter = 0.125 / 4
  const expected = [0, 1, 2, 3, 16, 32, 33, 34, 35].map(
    (quarters) => quarters * quarter
  )
  t.is(hats.length, expected.length)
  for (const [index, at] of hats.entries()) {
    t.true(Math.abs(at - start - expected[index]!) < 1e-9, `hit ${index}`)
  }

  machine.dispose()
})

test('exports write the hits that play, the same each time', (t) => {
  let pattern = patternFromText(PADS.length, { [KICK]: 'xxxxxxxx' }, 8)
  for (let step = 0; step < 8; step++) {
    pattern = setChance(pattern, KICK, step, 50)
  }

  pattern = setChance(pattern, KICK, 0, 100)
  pattern = setRatchet(pattern, KICK, 0, 2)
  const bank = withPattern({ ...createBank(), tempo: 120 }, pattern)
  const steps = exportedHits(bank, 0, 4)
  const played = steps.filter((hits) => hits.length > 0).length
  // Every loop starts with the sure step; about half the others play.
  t.true(played > 8 && played < 32, `played ${played}`)
  t.deepEqual(exportedHits(bank, 0, 4), steps)
  // Another seed makes another take.
  t.notDeepEqual(exportedHits(bank, 0, 4, 2), steps)

  const midi = readMidi(patternToMidi(bank, 0, 4))
  const expected = steps.flatMap((hits, index) =>
    hits.flatMap((hit) =>
      hit.ratchet === 2 ? [index * 24, index * 24 + 12] : index * 24
    )
  )
  t.deepEqual(
    midi.notes.map((note) => note.tick),
    expected
  )
  // The ratchet's notes are half as long.
  t.is(midi.notes[0]!.duration, 6)
  t.deepEqual(patternToMidi(bank, 0, 4), patternToMidi(bank, 0, 4))

  const sounds = kitSounds(KITS[0]!)
  t.deepEqual(
    patternToWav(bank, sounds, 0, 2),
    patternToWav(bank, sounds, 0, 2)
  )
  // The audio has a hit where the MIDI file does, and silence where a step
  // didn't come up: compare against a pattern of only the steps that play.
  let fixed = createPattern(PADS.length, 8)
  for (const [index, hits] of exportedHits(bank, 0, 1).entries()) {
    if (hits.length > 0) {
      fixed = setRatchet(
        setStep(fixed, KICK, index, 2),
        KICK,
        index,
        hits[0]!.ratchet ?? 1
      )
    }
  }

  t.deepEqual(
    renderPattern(bank, sounds, 0, 1),
    renderPattern(withPattern(bank, fixed), sounds, 0, 1)
  )
})

test("the ; and ' keys set chance and ratchet, say so, and undo", (t) => {
  const time = new FakeTime()
  const machine = new DrumMachine({
    output: new RecordingOutput(time.clock),
    bank: createBank(),
    timers: time.timers,
    countIn: 0,
  })
  const controls = new Controls({ machine, initialView: 'steps' })
  controls.handle(press(';'))
  t.is(getChance(machine.currentPattern, KICK, 0), 75)
  t.is(machine.getState().message, 'Kick, step 1: plays 75% of the time')
  controls.handle(press(';', { shift: true }))
  t.is(machine.getState().message, 'Kick, step 1: plays every time')
  controls.handle(press("'"))
  controls.handle(press("'"))
  t.is(getRatchet(machine.currentPattern, KICK, 0), 3)
  t.is(machine.getState().message, 'Kick, step 1: 3 hits')
  controls.handle(press("'", { shift: true }))
  t.is(getRatchet(machine.currentPattern, KICK, 0), 2)
  for (let undo = 0; undo < 3; undo++) {
    controls.handle(press('u'))
  }

  t.is(getRatchet(machine.currentPattern, KICK, 0), 1)
  // Not on the Sounds screen.
  controls.handle(press('\t', { name: 'tab', char: '' }))
  controls.handle(press(';'))
  t.is(getChance(machine.currentPattern, KICK, 0), 100)
  const rows = HELP_SECTIONS.flatMap(([, keys]) => keys)
  t.true(rows.some(([key]) => key === "; '  Shift"))
  machine.dispose()
})

test('the grid marks chances and ratchets', (t) => {
  let pattern = patternFromText(1, { 0: 'xxxxo' })
  pattern = setChance(pattern, 0, 1, 50)
  pattern = setRatchet(pattern, 0, 2, 3)
  pattern = setRatchet(setChance(pattern, 0, 3, 25), 0, 3, 2)
  const wide = [0, 1, 2, 3, 4, 5].map((step) => stepGlyph(pattern, 0, step))
  t.deepEqual(wide, ['▓▓', '▓½', '▓3', '¼2', '░░', '··'])
  const narrow = [0, 1, 2, 3].map((step) =>
    stepGlyph(pattern, 0, step, { narrow: true })
  )
  t.deepEqual(narrow, ['▓', '½', '3', '2'])
  t.is(stepGlyph(pattern, 0, 1, { cursor: true }), '▪½')
  t.is(padRowText(pattern, 0, 0, 5), '▓½32 ░')

  const bank = createBank()
  const { lastFrame, unmount } = render(
    <Grid
      pattern={pattern}
      cursor={undefined}
      playhead={undefined}
      active={new Set()}
      settings={bank.pads}
      firstStep={0}
      steps={16}
    />
  )
  t.true(lastFrame()?.includes('▓▓ ▓½ ▓3 ¼2'))
  unmount()
})
