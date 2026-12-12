import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { parseStreamPlayer, type StreamPlayer } from '@gfargo/tsoundkit/players'
import {
  failureReason,
  launchStreamPlayer,
  PlayerSwitcher,
  STARTUP_SECONDS,
  StreamOutput,
  STUCK_SECONDS,
  type LaunchPlayer,
  type PlayerProcess,
  type Sink,
} from '../audio/output.js'
import { FakeTime } from './helpers.js'

const fakeSink = () => {
  const chunks: Uint8Array[] = []
  let full = false
  let closed = false
  const sink: Sink = {
    write(chunk) {
      chunks.push(chunk)
      return !full
    },
    onDrain() {
      // Never drains.
    },
    close() {
      closed = true
    },
  }
  return {
    sink,
    frames: () => chunks.reduce((sum, chunk) => sum + chunk.length, 0) / 4,
    fill(value: boolean) {
      full = value
    },
    get closed() {
      return closed
    },
  }
}

const fakeProcess = () => {
  const signals: Array<string | undefined> = []
  const child = Object.assign(new EventEmitter(), {
    signals,
    kill(signal?: NodeJS.Signals) {
      signals.push(signal)
      child.emit('exit')
      return true
    },
  })
  return child
}

const player = (name: string): StreamPlayer => ({
  name,
  command: name,
  args: () => [],
  latency: 0.05,
})

/**
A launcher that starts the named players and refuses the rest.
*/
const fakeLauncher = (starts: (name: string) => boolean) => {
  const tried: string[] = []
  const sinks = new Map<string, ReturnType<typeof fakeSink>>()
  const processes = new Map<string, ReturnType<typeof fakeProcess>>()
  const launch: LaunchPlayer = async (candidate, { attach }) => {
    tried.push(candidate.name)
    const sink = fakeSink()
    sinks.set(candidate.name, sink)
    attach(sink.sink)
    if (!starts(candidate.name)) {
      sink.sink.close()
      return `${candidate.name}: no device`
    }

    const child = fakeProcess()
    processes.set(candidate.name, child)
    return child
  }

  return { launch, tried, sinks, processes }
}

const setUp = (starts: (name: string) => boolean, maxSwitches = 3) => {
  const time = new FakeTime()
  const first = fakeSink()
  const output = new StreamOutput({
    name: 'pacat',
    sink: first.sink,
    clock: time.clock,
    timers: time.timers,
    sampleRate: 1000,
    startupSeconds: 1.5,
  })
  const changes: Array<string | undefined> = []
  const messages: string[] = []
  const problems: string[] = []
  output.onPlayerChange = (name, message) => {
    changes.push(name)
    messages.push(message)
  }

  output.onProblem = (message) => {
    problems.push(message)
  }

  const launcher = fakeLauncher(starts)
  const child = fakeProcess()
  const candidates = [player('pacat'), player('sox'), player('ffplay')]
  const switcher = new PlayerSwitcher({
    output,
    player: candidates[0]!,
    process: child,
    candidates,
    launch: launcher.launch,
    available: () => true,
    clock: time.clock,
    maxSwitches,
  })
  return {
    time,
    first,
    output,
    changes,
    messages,
    problems,
    launcher,
    child,
    switcher,
  }
}

const settle = async () =>
  new Promise((resolve) => {
    setImmediate(resolve)
  })

test('when the player quits, sound moves to the next one that starts', async (t) => {
  const { time, output, changes, messages, launcher, child } = setUp(
    (name) => name === 'sox'
  )
  time.advance(0.5)
  child.emit('exit')
  await settle()
  t.deepEqual(launcher.tried, ['pacat', 'sox'])
  t.is(output.name, 'sox')
  t.deepEqual(changes, ['sox'])
  t.is(messages[0], 'pacat stopped, so sound moved to sox')
  // The clock and the mix keep going into the new player.
  const before = output.now()
  const written = launcher.sinks.get('sox')!.frames()
  time.advance(0.2)
  t.true(output.now() > before + 0.19)
  t.true(launcher.sinks.get('sox')!.frames() > written + 150)
  output.close()
})

test('the same player is tried again first', async (t) => {
  const { output, messages, launcher, child } = setUp(() => true)
  child.emit('exit')
  await settle()
  t.deepEqual(launcher.tried, ['pacat'])
  t.is(output.name, 'pacat')
  t.is(messages[0], 'pacat stopped, so it was restarted')
  output.close()
})

test('a player that stops reading is killed and replaced', async (t) => {
  const { time, first, output, launcher, child } = setUp(
    (name) => name === 'ffplay'
  )
  first.fill(true)
  time.advance(1)
  t.deepEqual(child.signals, [])
  time.advance(1)
  t.deepEqual(child.signals, ['SIGKILL'])
  await settle()
  t.is(output.name, 'ffplay')
  t.deepEqual(launcher.tried, ['pacat', 'sox', 'ffplay'])
  output.close()
})

test('when no player starts, the clock keeps going without sound', async (t) => {
  const { time, output, changes, problems, launcher, child } = setUp(
    () => false
  )
  child.emit('exit')
  await settle()
  t.deepEqual(changes, [undefined])
  t.deepEqual(problems, [
    "pacat stopped and no other player started, so there's no sound",
  ])
  const before = output.now()
  const { frame } = output.mixer
  const written = launcher.sinks.get('ffplay')!.frames()
  time.advance(0.3)
  t.true(output.now() > before + 0.29)
  t.true(output.mixer.frame > frame + 250)
  t.is(launcher.sinks.get('ffplay')!.frames(), written)
  output.close()
})

test('a player that stops again soon gives way to the next one', async (t) => {
  const { output, changes, launcher, child } = setUp(() => true)
  child.emit('exit')
  await settle()
  launcher.processes.get('pacat')!.emit('exit')
  await settle()
  t.deepEqual(launcher.tried, ['pacat', 'sox'])
  t.deepEqual(changes, ['pacat', 'sox'])
  t.is(output.name, 'sox')
  output.close()
})

test('a player that keeps stopping is given up on', async (t) => {
  const { output, changes, problems, launcher, child } = setUp(() => true, 2)
  child.emit('exit')
  await settle()
  launcher.processes.get('pacat')!.emit('exit')
  await settle()
  t.is(launcher.tried.length, 2)
  // A third stop inside a minute is one too many.
  launcher.processes.get('sox')!.emit('exit')
  await settle()
  t.is(launcher.tried.length, 2)
  t.deepEqual(changes, ['pacat', 'sox', undefined])
  t.deepEqual(problems, [
    'Sound players keep stopping, so sound is off. Restart tDrums to try again.',
  ])
  output.close()
})

test('closing the output does not start another player', async (t) => {
  const { output, launcher, child } = setUp(() => true)
  output.close()
  child.emit('exit')
  await settle()
  t.deepEqual(launcher.tried, [])
})

test('the reason given is the last line that names a failure', (t) => {
  t.is(
    failureReason(
      'ALSA lib conf.c:5208:(snd_config_expand) Args evaluation error\nsomething\nFailed to open audio device\n',
      1
    ),
    'Failed to open audio device'
  )
  t.is(failureReason('', 3), 'quit with code 3')
})

const script = (body: string) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-switch-'))
  const file = path.join(directory, 'player.sh')
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  return file
}

test('a real player that quits mid-session is replaced', async (t) => {
  // Reads for a second, then quits.
  const quitter = parseStreamPlayer(
    `sh ${script('exec timeout 1 cat > /dev/null')}`
  )!
  const steady = parseStreamPlayer(`sh ${script('exec cat > /dev/null')}`)!
  steady.name = 'steady'
  let output: StreamOutput | undefined
  const started = await launchStreamPlayer(quitter, {
    attach(sink) {
      output = new StreamOutput({ name: 'quitter', sink })
    },
    onProgress() {
      // No progress lines.
    },
  })
  t.not(typeof started, 'string')
  const changed = new Promise<string | undefined>((resolve) => {
    output!.onPlayerChange = (name) => {
      resolve(name)
    }
  })
  // eslint-disable-next-line no-new -- it watches the player
  new PlayerSwitcher({
    output: output!,
    player: quitter,
    process: started as PlayerProcess,
    candidates: [steady],
    available: (candidate) => candidate === steady,
  })
  t.is(await changed, 'steady')
  const { frame } = output!.mixer
  await new Promise((resolve) => {
    setTimeout(resolve, 200)
  })
  t.true(output!.mixer.frame > frame + 44_100 * 0.15)
  output!.close()
})

test('a real player that stops reading is replaced', async (t) => {
  // Never reads its input.
  const stuck = parseStreamPlayer(`sh ${script('exec sleep 30')}`)!
  stuck.name = 'stuck'
  const steady = parseStreamPlayer(`sh ${script('exec cat > /dev/null')}`)!
  steady.name = 'steady'
  let output: StreamOutput | undefined
  const started = await launchStreamPlayer(stuck, {
    attach(sink) {
      output = new StreamOutput({ name: 'stuck', sink, startupSeconds: 1 })
    },
    onProgress() {
      // No progress lines.
    },
  })
  t.not(typeof started, 'string')
  const changed = new Promise<string | undefined>((resolve) => {
    output!.onPlayerChange = (name) => {
      resolve(name)
    }
  })
  // eslint-disable-next-line no-new -- it watches the player
  new PlayerSwitcher({
    output: output!,
    player: stuck,
    process: started as PlayerProcess,
    candidates: [steady],
    available: (candidate) => candidate === steady,
  })
  t.is(await changed, 'steady')
  t.is(output!.name, 'steady')
  output!.close()
})

const stuckSetup = () => {
  const time = new FakeTime()
  let stuck = 0
  let taking = false
  let drain: (() => void) | undefined
  const output = new StreamOutput({
    name: 'player',
    sink: {
      write: () => taking,
      onDrain(callback) {
        drain = callback
      },
      close() {
        // Nothing to close.
      },
    },
    clock: time.clock,
    timers: time.timers,
    sampleRate: 1000,
  })
  output.onPlayerStuck = () => {
    stuck++
  }

  return {
    output,
    run(seconds: number, each?: () => void) {
      for (let step = 0; step < Math.round(seconds / 0.05); step++) {
        each?.()
        time.advance(0.05)
      }
    },
    startTaking() {
      taking = true
      drain?.()
    },
    stopTaking() {
      taking = false
    },
    stuck: () => stuck,
  }
}

test('a player that never starts reading is reported stuck once', (t) => {
  const { output, run, stuck } = stuckSetup()
  run(STARTUP_SECONDS - 0.5)
  t.is(stuck(), 0)
  run(2)
  t.is(stuck(), 1)
  output.close()
})

test('a player slow to open its sound device is given time', (t) => {
  // SoX on macOS can take a few seconds before it reads anything.
  const { output, run, startTaking, stuck } = stuckSetup()
  run(3)
  startTaking()
  run(5)
  t.is(stuck(), 0)
  output.close()
})

test('a player that stops taking audio after playing is stuck soon', (t) => {
  const { output, run, startTaking, stopTaking, stuck } = stuckSetup()
  startTaking()
  run(1)
  stopTaking()
  run(STUCK_SECONDS - 0.2)
  t.is(stuck(), 0)
  run(0.5)
  t.is(stuck(), 1)
  output.close()
})

test('a player that still reports progress is not stuck', (t) => {
  const { output, run, startTaking, stopTaking, stuck } = stuckSetup()
  startTaking()
  run(1)
  stopTaking()
  let read = 1
  run(4, () => {
    read += 0.05
    output.syncToPlayer({ readSeconds: read })
  })
  t.is(stuck(), 0)
  output.close()
})
