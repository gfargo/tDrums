import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { render } from 'ink-testing-library'
import React, { useEffect } from 'react'
import {
  FakeTime,
  delay,
  eventually,
  keyPress,
  kittyKey,
  resize,
} from '@gfargo/tsoundkit/testing'
import { createBank } from '../bank.js'
import { DrumMachine } from '../machine.js'
import App from '../ui/app.js'
import { Controls } from '../ui/controls.js'
import { RecordingOutput } from './helpers.js'

const makeMachine = () => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock)
  const machine = new DrumMachine({
    output,
    bank: createBank(),
    timers: time.timers,
  })
  return { time, output, machine }
}

const controlsFor = (folder?: string) => {
  const { machine } = makeMachine()
  let quits = 0
  const controls = new Controls({
    machine,
    ...(folder !== undefined && { slicesFolder: folder }),
    onQuit() {
      quits++
    },
  })
  return { machine, controls, quits: () => quits }
}

const CTRL_C = keyPress('c', { ctrl: true })

test('Ctrl+C quits from the pads, once, without asking', (t) => {
  const { controls, quits } = controlsFor()
  controls.handle(CTRL_C)
  t.is(quits(), 1)
})

test('Ctrl+C quits with the help open', (t) => {
  const { controls, quits } = controlsFor()
  controls.handle(keyPress('/'))
  t.true(controls.getState().showHelp)
  controls.handle(CTRL_C)
  t.is(quits(), 1)
})

test('Ctrl+C quits with the sample set picker open', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-quit-'))
  t.teardown(() => {
    fs.rmSync(folder, { recursive: true, force: true })
  })
  const { controls, quits } = controlsFor(folder)
  controls.handle(keyPress('`'))
  t.not(controls.getState().sets, undefined)
  controls.handle(CTRL_C)
  t.is(quits(), 1)
})

test('only the press of Ctrl+C quits, not its repeat or release', (t) => {
  const { controls, quits } = controlsFor()
  controls.handle(keyPress('c', { ctrl: true, type: 'press' }))
  controls.handle(keyPress('c', { ctrl: true, type: 'repeat' }))
  controls.handle(keyPress('c', { ctrl: true, type: 'release' }))
  t.is(quits(), 1)
})

test('Ctrl+C stops nothing by itself: the save on the way out does that', (t) => {
  const { machine, controls } = controlsFor()
  machine.play()
  controls.handle(CTRL_C)
  t.true(machine.getState().playing)
})

/**
The app, with a count of how often Ink took it down.
*/
const renderCounting = () => {
  const { machine } = makeMachine()
  let ended = 0
  function Watch({
    children,
  }: {
    readonly children: React.ReactNode
  }): React.ReactNode {
    useEffect(
      () => () => {
        ended++
      },
      []
    )
    return children
  }

  const app = render(
    <Watch>
      <App machine={machine} outputName="test" outputKind="silent" />
    </Watch>
  )
  return { ...app, machine, ended: () => ended }
}

test('Ctrl+C ends the app from the main screen', async (t) => {
  const { stdin, ended } = renderCounting()
  await delay(20)
  stdin.write('\u{3}')
  t.true(await eventually(() => ended() === 1))
})

test('Ctrl+C ends the app from the help', async (t) => {
  const { stdin, lastFrame, ended } = renderCounting()
  await delay(20)
  stdin.write('?')
  t.true(await eventually(() => lastFrame()?.includes('closes help')))
  stdin.write('\u{3}')
  t.true(await eventually(() => ended() === 1))
})

test('Ctrl+C ends the app from a window too small to draw in', async (t) => {
  const { stdin, stdout, lastFrame, ended } = renderCounting()
  resize(stdout, 40, 16)
  t.true(await eventually(() => lastFrame()?.includes('needs a bigger window')))
  stdin.write('\u{3}')
  t.true(await eventually(() => ended() === 1))
})

test('Ctrl+C from a kitty terminal ends the app on the press', async (t) => {
  const { stdin, ended } = renderCounting()
  await delay(20)
  stdin.write(kittyKey('c', 'press', { ctrl: true }))
  t.true(await eventually(() => ended() === 1))
  stdin.write(kittyKey('c', 'release', { ctrl: true }))
  await delay(20)
  t.is(ended(), 1)
})
