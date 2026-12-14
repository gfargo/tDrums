import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import {
  PAD_LAYOUTS,
  padIndex,
  padKey,
  padKeyRows,
  setPadKeys,
  trackForKey,
} from '../drums/pads.js'
import { padKeysFor, readSettings } from '../settings.js'
import { helpLayout } from '../ui/help.js'
import { padKeysProblem } from '../ui/keys.js'

const read = (padKeys: string) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-pad-keys-'))
  const file = path.join(folder, 'settings.json')
  fs.writeFileSync(file, JSON.stringify({ padKeys }))
  const result = readSettings(file)
  fs.rmSync(folder, { recursive: true, force: true })
  return { ...result, file }
}

test.serial('the pads play on the keys they are given', (t) => {
  t.is(trackForKey('z'), padIndex('kick'))
  setPadKeys(PAD_LAYOUTS.azerty)
  try {
    // On an AZERTY keyboard the kick's key types W, and the rim's types A.
    t.is(trackForKey('w'), padIndex('kick'))
    t.is(trackForKey('W'), padIndex('kick'))
    t.is(trackForKey('a'), padIndex('rim'))
    t.is(trackForKey('q'), padIndex('clap'))
    t.is(trackForKey('z'), padIndex('cowbell'))
    t.is(padKey(padIndex('kick')), 'w')
  } finally {
    setPadKeys(PAD_LAYOUTS.qwerty)
  }

  t.is(trackForKey('z'), padIndex('kick'))
})

test('every layout tDrums knows can be used', (t) => {
  for (const keys of Object.values(PAD_LAYOUTS)) {
    t.is(padKeysProblem(keys), undefined)
  }
})

test('the padKeys setting takes a layout or a key for each pad', (t) => {
  const layout = read('AZERTY')
  t.deepEqual(layout.problems, [])
  t.deepEqual(padKeysFor(layout.settings.padKeys), PAD_LAYOUTS.azerty)
  // The same keys, with the kick and snare on the top row instead.
  const own = read('qwazcvsdfrex')
  t.deepEqual(own.problems, [])
  t.deepEqual(padKeysFor(own.settings.padKeys), [...'qwazcvsdfrex'])
  t.is(padKeysFor(undefined), undefined)
})

test('pad keys that would clash or not work are skipped', (t) => {
  const problem = (padKeys: string) => {
    const { settings, problems, file } = read(padKeys)
    t.is(settings.padKeys, undefined)
    return problems[0]?.replace(file, 'FILE')
  }

  t.is(
    problem('dvorak'),
    '"padKeys" in FILE needs "qwerty" or "azerty", or 12 keys, one for each pad, so it was skipped'
  )
  // QWERTZ puts the kick on Y, which is redo.
  t.is(
    problem('yxaqcvsdfrew'),
    '"padKeys" in FILE can\'t use Y, which is already redo, so it was skipped'
  )
  t.is(
    problem('zzaqcvsdfrew'),
    '"padKeys" in FILE has Z twice, so it was skipped'
  )
  t.is(
    problem('ZXAQCVSDFREW'),
    '"padKeys" in FILE needs 12 lowercase keys, one for each pad, so it was skipped'
  )
  t.regex(problem('1xaqcvsdfrew')!, /can't use 1, which is already/v)
})

test('Backspace and \\ cannot be pad keys: one takes back a hit, one clears', (t) => {
  const keys = [...PAD_LAYOUTS.qwerty]
  for (const key of ['\u{7F}', '\b']) {
    t.is(
      padKeysProblem([key, ...keys.slice(1)]),
      '--padKeys needs 12 lowercase keys, one for each pad'
    )
  }

  t.is(
    padKeysProblem(['\\', ...keys.slice(1)]),
    "--padKeys can't use \\, which is already clear row or pattern"
  )
})

test.serial('the help and the footer name the keys the pads are on', (t) => {
  t.is(padKeyRows(), 'QWER ASDF ZXCV')
  setPadKeys(PAD_LAYOUTS.azerty)
  try {
    t.is(padKeyRows(), 'AZER QSDF WXCV')
    const { pages } = helpLayout({
      width: 100,
      height: 60,
      mode: 'unknown',
      syncText: undefined,
    })
    const shown = JSON.stringify(pages)
    t.true(shown.includes('AZER QSDF WXCV'))
    t.false(shown.includes('QWER ASDF ZXCV'))
  } finally {
    setPadKeys(PAD_LAYOUTS.qwerty)
  }
})
