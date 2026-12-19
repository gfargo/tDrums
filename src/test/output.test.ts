import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { spawn } from 'node:child_process'
import test from 'ava'
import { isOnPath } from '@gfargo/tsoundkit/players'
import { AudioStream } from '@gfargo/tsoundkit/stream'
import { decodeWav } from '@gfargo/tsoundkit/wav'
import {
  FileOutput,
  openOutput,
  removeStaleWavFolders,
  SilentOutput,
  type StreamOutput,
} from '../audio/output.js'
import { FakeTime } from './helpers.js'

const fakeSpawn = () => {
  const started: Array<{ command: string; args: string[]; killed: boolean }> =
    []
  const children: EventEmitter[] = []
  const spawnProcess = ((command: string, commandArguments: string[]) => {
    const record = { command, args: commandArguments, killed: false }
    started.push(record)
    const child = Object.assign(new EventEmitter(), {
      kill() {
        record.killed = true
        child.emit('exit', null)
        return true
      },
    })
    children.push(child)
    return child
  }) as unknown as typeof spawn
  return { started, children, spawnProcess }
}

const temporaryDirectory = () =>
  fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-output-'))

test('the file output writes velocity layers and plays them on time', (t) => {
  const time = new FakeTime()
  const fake = fakeSpawn()
  const directory = temporaryDirectory()
  const output = new FileOutput(
    { name: 'player', command: 'player', args: (file) => ['-q', file] },
    {
      directory,
      clock: time.clock,
      timers: time.timers,
      spawnProcess: fake.spawnProcess,
    }
  )
  output.load('kick', new Float32Array(100).fill(0.5))
  const files = fs.readdirSync(directory)
  t.is(files.length, 4)
  const loudest = files.find((file) => file.endsWith('-3.wav'))!
  const decoded = decodeWav(fs.readFileSync(path.join(directory, loudest)))
  t.true(Math.abs(decoded.data[0]! - 0.5) < 0.01)

  output.play('kick', 0.5, { gain: 0.35 })
  t.is(fake.started.length, 0)
  time.advance(0.5)
  t.is(fake.started.length, 1)
  t.is(fake.started[0]!.args[0], '-q')
  t.true(fake.started[0]!.args[1]!.endsWith('-0.wav'))

  output.play('unknown', 0)
  t.is(fake.started.length, 1)
  output.close()
  t.false(fs.existsSync(directory))
})

test('the file output chokes open hats', (t) => {
  const time = new FakeTime()
  const fake = fakeSpawn()
  const output = new FileOutput(
    { name: 'player', command: 'player', args: (file) => [file] },
    {
      directory: temporaryDirectory(),
      clock: time.clock,
      timers: time.timers,
      spawnProcess: fake.spawnProcess,
    }
  )
  output.load('openHat', new Float32Array(10))
  output.load('closedHat', new Float32Array(10))
  output.play('openHat', 0, { chokeGroup: 'hat' })
  output.play('closedHat', 0, { chokeGroup: 'hat' })
  t.true(fake.started[0]!.killed)
  t.false(fake.started[1]!.killed)
  output.close()
})

test('the file output drops queued hits but lets a playing one finish', (t) => {
  const time = new FakeTime()
  const fake = fakeSpawn()
  const output = new FileOutput(
    { name: 'player', command: 'player', args: (file) => [file] },
    {
      directory: temporaryDirectory(),
      clock: time.clock,
      timers: time.timers,
      spawnProcess: fake.spawnProcess,
    }
  )
  output.load('kick', new Float32Array(10))
  output.play('kick', 0)
  output.play('kick', 0.1)
  output.cancelScheduled()
  time.advance(0.5)
  t.is(fake.started.length, 1)
  t.false(fake.started[0]!.killed)
  output.close()
})

test('the file output limits how many players run at once', (t) => {
  const time = new FakeTime()
  const fake = fakeSpawn()
  const output = new FileOutput(
    { name: 'player', command: 'player', args: (file) => [file] },
    {
      directory: temporaryDirectory(),
      clock: time.clock,
      timers: time.timers,
      spawnProcess: fake.spawnProcess,
      maxProcesses: 2,
    }
  )
  output.load('snare', new Float32Array(10))
  for (let index = 0; index < 3; index++) {
    output.play('snare', 0)
  }

  t.true(fake.started[0]!.killed)
  output.close()
})

test('the silent output keeps time', (t) => {
  let now = 10
  const output = new SilentOutput(() => now)
  now = 12.5
  t.is(output.now(), 2.5)
  t.is(output.kind, 'silent')
})

test('asking for no sound gives the silent output', async (t) => {
  const { output } = await openOutput({ prefer: 'none' })
  t.is(output.kind, 'silent')
  t.deepEqual(output.sound, { off: true })
  output.close()
})

test('no sound with tFx on still runs the mixer through the FxSend', async (t) => {
  const { output, problems } = await openOutput({ prefer: 'none', fx: true })
  t.is(output.kind, 'silent')
  t.is(output.name, 'off')
  t.deepEqual(problems, [])
  const stream = output as StreamOutput
  t.true(stream.stream instanceof AudioStream)
  t.false(stream.closed)
  output.load('snare', new Float32Array(10))
  t.notThrows(() => {
    output.play('snare', output.now() + 0.1)
  })
  output.close()
  t.true(stream.closed)
})

test('no sound with tFx off keeps time with no send', async (t) => {
  const { output } = await openOutput({ prefer: 'none', fx: false })
  t.is(output.kind, 'silent')
  t.is((output as StreamOutput).send, undefined)
  output.close()
})

test('a stream player that quits at once is reported', async (t) => {
  const { output, problems } = await openOutput({ streamCommand: 'false' })
  t.is(output.kind, 'silent')
  t.is(problems.length, 1)
  t.regex(problems[0]!, /false/v)
  t.deepEqual(output.sound, { failed: true })
  output.close()
})

test('a stream player that keeps running is used', async (t) => {
  const { output, problems } = await openOutput({ streamCommand: 'sleep 5' })
  t.is(output.kind, 'stream')
  t.is(output.name, 'sleep')
  t.deepEqual(problems, [])
  output.close()
})

test('a stream sent to tFx plays and closes the same, with tFx not running', async (t) => {
  const { output } = await openOutput({ streamCommand: 'sleep 5', fx: true })
  t.is(output.kind, 'stream')
  t.is(output.name, 'sleep')
  output.close()
  t.true((output as StreamOutput).closed)
})

test('a missing player falls back to no sound', async (t) => {
  const { output, problems } = await openOutput({
    fileCommand: 'tdrums-no-such-player {file}',
  })
  t.is(output.kind, 'silent')
  t.deepEqual(problems, ["Couldn't find tdrums-no-such-player"])
  output.close()
})

test("an output tDrums doesn't know is named with the ones it does", async (t) => {
  const { output, problems } = await openOutput({
    prefer: 'tdrums-no-such-player',
    platform: 'linux',
  })
  t.is(output.kind, 'silent')
  t.deepEqual(problems, [
    "tdrums-no-such-player isn't a player tDrums knows. Try pacat, aplay, sox, ffplay, pw-play, paplay, none.",
  ])
  output.close()
})

// Skipped where PowerShell is installed, as on Windows.
const withoutPowerShell = isOnPath('powershell') ? test.skip : test

withoutPowerShell("an output that isn't installed says so", async (t) => {
  const { output, problems } = await openOutput({
    prefer: 'PowerShell',
    platform: 'win32',
  })
  t.is(output.kind, 'silent')
  t.is(problems.length, 1)
  t.regex(problems[0]!, /^PowerShell isn't installed\. /v)
  output.close()
})

test('WAV folders left by crashed runs are cleared, and nothing else', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-test-root-'))
  const folder = (name: string, files: string[]) => {
    fs.mkdirSync(path.join(root, name))
    for (const file of files) {
      fs.writeFileSync(path.join(root, name, file), '')
    }
  }

  const dead = (1001).toString(36)
  const alive = (1002).toString(36)
  folder(`tdrums-${dead}`, ['kick-0123456789-0.wav', 'snare-abcdef0123-3.wav'])
  folder(`tdrums-${alive}`, ['kick-0123456789-0.wav'])
  folder(`tdrums-${(1003).toString(36)}`, ['notes.txt'])
  folder('other', ['kick-0123456789-0.wav'])
  fs.writeFileSync(path.join(root, `tdrums-${(1004).toString(36)}`), '')

  const removed = removeStaleWavFolders(root, (pid) => pid === 1002)
  t.deepEqual(removed, [path.join(root, `tdrums-${dead}`)])
  t.deepEqual(fs.readdirSync(root).toSorted(), [
    'other',
    `tdrums-${alive}`,
    `tdrums-${(1003).toString(36)}`,
    `tdrums-${(1004).toString(36)}`,
  ])
  fs.rmSync(root, { recursive: true, force: true })
})
