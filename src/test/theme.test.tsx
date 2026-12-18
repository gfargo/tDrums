import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import { createBank } from '../bank.js'
import { DrumMachine } from '../machine.js'
import { readSettings } from '../settings.js'
import App from '../ui/app.js'
import {
  FAMILY_BRIGHT,
  FAMILY_COLOR,
  FAMILY_PAPER,
  ink,
  paper,
  setTheme,
} from '../ui/theme.js'
import { FakeTime, RecordingOutput } from './helpers.js'

const read = (theme: string) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-theme-'))
  const file = path.join(folder, 'settings.json')
  fs.writeFileSync(file, JSON.stringify({ theme }))
  const result = readSettings(file)
  fs.rmSync(folder, { recursive: true, force: true })
  return result
}

const delay = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

test('the theme setting takes auto, dark or light and turns down anything else', (t) => {
  t.is(read('light').settings.theme, 'light')
  t.is(read('dark').settings.theme, 'dark')
  t.is(read('auto').settings.theme, 'auto')
  const wrong = read('white')
  t.is(wrong.settings.theme, undefined)
  t.true(
    wrong.problems.some((problem) => problem.includes('auto, dark, light'))
  )
})

test.serial('the dark theme keeps the usual terminal colours', (t) => {
  t.is(ink('yellow'), 'yellow')
  t.is(ink(undefined), undefined)
  t.is(paper('gray'), 'gray')
  t.is(FAMILY_COLOR.kick, 'red')
  t.is(FAMILY_BRIGHT.hat, 'cyanBright')
})

test.serial('the light theme darkens colours for a white background', (t) => {
  setTheme('light')
  try {
    // Yellow and cyan text vanish on white, so they become deeper tones.
    t.is(ink('yellow'), '#7d4e00')
    t.is(ink('cyan'), '#0a6b7c')
    // White text, used to stand out on a dark screen, turns black.
    t.is(ink('white'), 'black')
    t.is(ink('black'), 'black')
    // A pale highlight sits behind text, not a gray one.
    t.is(paper('gray'), '#d0d7de')
    t.is(paper('whiteBright'), '#d0d7de')
    t.is(FAMILY_COLOR.snare, '#7d4e00')
    t.is(FAMILY_BRIGHT.kick, '#e03127')
    // A lit pad's black letters sit on a mid-tone, not a dark one.
    t.is(FAMILY_PAPER.hat, '#168293')
    t.is(ink(undefined), undefined)
  } finally {
    setTheme('dark')
  }
})

test.serial('every screen draws in the light theme', async (t) => {
  setTheme('light')
  try {
    const time = new FakeTime()
    const machine = new DrumMachine({
      output: new RecordingOutput(time.clock),
      bank: createBank(),
      timers: time.timers,
    })
    const app = render(
      <App machine={machine} outputName="test" outputKind="silent" />
    )
    await delay(20)
    for (const key of ['\t', '\t', '?', '?']) {
      app.stdin.write(key)
      // eslint-disable-next-line no-await-in-loop
      await delay(20)
      t.truthy(app.lastFrame())
    }

    app.unmount()
  } finally {
    setTheme('dark')
  }
})
