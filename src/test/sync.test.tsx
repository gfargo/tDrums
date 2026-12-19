import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import {
  barSeconds,
  retempo,
  type SyncChange,
  type SyncGrid,
} from '@gfargo/tsoundkit/sync'
import { createStreamOutput, SAMPLE_RATE } from '../audio/output.js'
import { createBank, type Bank } from '../bank.js'
import { PADS } from '../drums/pads.js'
import { DrumMachine } from '../machine.js'
import { patternFromText } from '../sequencer/pattern.js'
import { Transport } from '../sequencer/transport.js'
import { alignBar, SYNC_APP, syncedStart, type BeatLink } from '../sync.js'
import App, { MIN_COLUMNS } from '../ui/app.js'
import { fitParts, headerParts, showWait } from '../ui/header.js'
import {
  FakeTime,
  fakeSink,
  pcmOf,
  RecordingOutput,
  type PlayedHit,
} from './helpers.js'

const KICK = PADS.findIndex((pad) => pad.id === 'kick')

/**
A link to other apps that only does what a test says. Its clock runs
`offset` seconds ahead of the test's clock.
*/
class FakeLink implements BeatLink {
  grid: SyncGrid
  role: 'leader' | 'follower'
  apps: string[]
  offset: number
  readonly sent: number[] = []
  closed = false
  private readonly listeners = new Set<(change: SyncChange) => void>()

  constructor(
    private readonly time: FakeTime,
    {
      grid,
      role = 'leader',
      apps = role === 'leader' ? [SYNC_APP] : ['tband', SYNC_APP],
      offset = 0,
    }: {
      grid: SyncGrid
      role?: 'leader' | 'follower'
      apps?: string[]
      offset?: number
    }
  ) {
    this.grid = grid
    this.role = role
    this.apps = apps
    this.offset = offset
  }

  get now(): number {
    return this.time.time + this.offset
  }

  setTempo(tempo: number): void {
    this.sent.push(tempo)
    if (this.role === 'leader') {
      this.changeTempo(tempo, SYNC_APP)
    }
  }

  /**
  Another app (or the leader echoing this one) changed the tempo.
  */
  changeTempo(tempo: number, app: string): void {
    this.grid = retempo(this.grid, tempo, this.now)
    this.emit({ grid: this.grid, reason: 'tempo', app })
  }

  emit(change: SyncChange): void {
    for (const listener of this.listeners) {
      listener(change)
    }
  }

  onChange(listener: (change: SyncChange) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  close(): void {
    this.closed = true
  }

  get listening(): number {
    return this.listeners.size
  }
}

const kickEvery = (steps: string) => (bank: Bank) => ({
  ...bank,
  current: 0,
  patterns: bank.patterns.with(
    0,
    patternFromText(PADS.length, { [KICK]: steps }, steps.length)
  ),
})

/**
A machine on a link whose clock is 5 s ahead of the output's. The grid is
120 BPM, so bars start every 2 s: at 5.3, 7.3, 9.3... on the link's clock.
*/
const setup = ({
  role = 'leader',
  gridTempo = 120,
  latency = 0.05,
  countIn = 0,
  pattern = 'x...............',
}: {
  role?: 'leader' | 'follower'
  gridTempo?: number
  latency?: number
  countIn?: number
  pattern?: string
} = {}) => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock, latency)
  const link = new FakeLink(time, {
    grid: { tempo: gridTempo, beatsPerBar: 4, anchor: 5.3 },
    role,
    offset: 5,
  })
  const machine = new DrumMachine({
    output,
    bank: kickEvery(pattern)({ ...createBank(), tempo: 120 }),
    timers: time.timers,
    lookahead: 0.1,
    countIn,
    sync: link,
  })
  return { time, output, link, machine }
}

/**
When a sound is heard, on the link's clock.
*/
const heard = (hit: PlayedHit, link: FakeLink, latency = 0.05) =>
  hit.time + latency + link.offset

const near = (a: number, b: number, within = 1e-6) => Math.abs(a - b) < within

const kicks = (output: RecordingOutput) =>
  output.played.filter((hit) => hit.id === 'kick')

const firstKick = (output: RecordingOutput, link: FakeLink) =>
  heard(kicks(output)[0]!, link)

/**
What the header says about playing, in a window `width` columns wide.
*/
const playLabel = (machine: DrumMachine, width = 200) => {
  const parts = fitParts(
    headerParts(machine.getState(), { sound: { player: 'test' } }),
    width
  )
  return showWait(parts, width)[1]!.text
}

const delay = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

test('a follower takes the tempo of the apps it joins', (t) => {
  const { machine, link } = setup({ role: 'follower', gridTempo: 90 })
  t.is(machine.bank.tempo, 90)
  t.deepEqual(link.sent, [])
  t.is(machine.getState().sync?.[0], 'Sync: following tband')
})

test('play starts on the next bar of the grid, allowing for latency', (t) => {
  const { machine, output, link, time } = setup()
  time.advance(1)
  machine.play()
  time.advance(0.5)
  // Nothing yet: the next bar on the grid is at 7.3, so the first kick is
  // scheduled for 2.25 on the output and heard 50 ms later.
  t.deepEqual(kicks(output), [])
  time.advance(1)
  const [first] = kicks(output)
  t.true(near(first!.time, 2.25))
  t.true(near(heard(first!, link), 7.3))
})

test('through a stream, bars are heard on the grid, as tPiano hears them', (t) => {
  // A player heard 50 ms after it's sent sound, behind a 40 ms lead. tPiano
  // puts a frame scheduled for t at t + latency - lead.
  const time = new FakeTime()
  const fake = fakeSink()
  const output = createStreamOutput({
    name: 'test',
    sink: fake.sink,
    clock: time.clock,
    timers: time.timers,
    lead: 0.04,
    sinkLatency: 0.05,
  })
  const link = new FakeLink(time, {
    grid: { tempo: 120, beatsPerBar: 4, anchor: 5.3 },
    role: 'leader',
    offset: 5,
  })
  const machine = new DrumMachine({
    output,
    bank: kickEvery('x...............')({ ...createBank(), tempo: 120 }),
    timers: time.timers,
    lookahead: 0.1,
    countIn: 0,
    sync: link,
  })
  time.advance(1)
  machine.play()
  time.advance(3.5)
  machine.stop()
  output.close()
  // Where the kicks start in what the player was sent, heard 50 ms on. The
  // last one still rings quietly when the next starts.
  const left = pcmOf(fake.chunks).filter((_, index) => index % 2 === 0)
  const starts: number[] = []
  for (const [frame, value] of left.entries()) {
    if (Math.abs(value) <= 0.01) {
      continue
    }

    const quietBefore = left
      .slice(Math.max(0, frame - 2000), frame)
      .every((sample) => Math.abs(sample) <= 0.01)
    if (quietBefore) {
      starts.push(frame / SAMPLE_RATE + 0.05 + link.offset)
    }
  }

  t.is(starts.length, 2, String(starts))
  t.true(near(starts[0]!, 7.3, 0.001), String(starts))
  t.true(near(starts[1]!, 9.3, 0.001), String(starts))
  const tPianoHeard = output.latency - 0.04
  t.true(near(output.heardDelay, tPianoHeard))
})

test('while play waits for the bar, the header counts down the beats', (t) => {
  const { machine, output, link, time } = setup()
  time.advance(1)
  machine.play()
  // 6.0 on the link; the first kick is heard on the bar at 7.3, 2.6 beats
  // away at 120 BPM.
  t.is(playLabel(machine), 'starts on the next bar, in 3 beats')
  time.advance(0.31)
  t.is(playLabel(machine), 'starts on the next bar, in 2 beats')
  time.advance(0.5)
  t.is(playLabel(machine), 'starts on the next bar, in 1 beat')
  t.deepEqual(kicks(output), [])
  // Playing from the downbeat on.
  time.advance(0.5)
  t.true(near(firstKick(output, link), 7.3))
  t.is(machine.getState().barWait, undefined)
  t.is(playLabel(machine), '▶ playing')
  time.advance(2)
  t.is(playLabel(machine), '▶ playing')
})

test('the countdown takes the room the header has', (t) => {
  const { machine, time } = setup()
  time.advance(1)
  machine.play()
  const parts = headerParts(machine.getState(), { sound: { player: 'test' } })
  // Just wide enough for every part as it is when playing.
  const exact =
    parts.reduce((total, part) => total + [...part.text].length, 0) +
    2 * (parts.length - 1)
  t.is(showWait(parts, exact)[1]!.text, 'in 3')
  t.is(showWait(parts, exact + 1)[1]!.text, 'in 3 beats')
  t.is(showWait(parts, exact + 8)[1]!.text, 'starts in 3 beats')
  // The other parts stay as they were.
  t.deepEqual(
    showWait(parts, exact)
      .slice(2)
      .map((part) => part.text),
    parts.slice(2).map((part) => part.text)
  )
})

test('a tempo change while waiting moves the countdown with the start', (t) => {
  const { machine, output, link, time } = setup()
  time.advance(1)
  machine.play()
  // At 60 BPM, 1.4 beats into the bar at 6.0, the nearest bar is at 8.6.
  link.changeTempo(60, 'tband')
  const wait = machine.getState().barWait!
  t.true(near(wait.startsAt, 8.6))
  t.is(wait.tempo, 60)
  t.is(playLabel(machine), 'starts on the next bar, in 3 beats')
  time.advance(2)
  t.is(playLabel(machine), 'starts on the next bar, in 1 beat')
  time.advance(1)
  t.true(near(firstKick(output, link), 8.6))
  t.is(playLabel(machine), '▶ playing')
})

test('with a count-in, the countdown runs until the first click', (t) => {
  const { machine, output, link, time } = setup({ countIn: 1 })
  time.advance(1)
  machine.toggleRecord()
  t.is(playLabel(machine), 'starts on the next bar, in 3 beats')
  time.advance(1.31)
  const firstClick = output.played.find((hit) => hit.id === 'click-high')!
  t.true(near(heard(firstClick, link), 7.3))
  t.is(machine.getState().barWait, undefined)
  t.is(machine.getState().countingIn, 4)
  t.is(playLabel(machine), '▶ playing')
})

test('the app shows the countdown in its header, then playing', async (t) => {
  const { machine, time } = setup()
  const app = render(
    <App machine={machine} outputName="test" outputKind="silent" />
  )
  // Narrow enough that the countdown fits whatever else the header shows.
  Object.defineProperties(app.stdout, {
    columns: { value: 46 },
    rows: { value: 30 },
  })
  app.stdout.emit('resize')
  time.advance(1)
  machine.play()
  await delay(20)
  const header = () => (app.lastFrame() ?? '').split('\n', 1)[0]!
  t.true(header().includes('in 3 beats'), header())
  t.false(header().includes('playing'), header())
  time.advance(0.31)
  await delay(20)
  t.true(header().includes('in 2 beats'), header())
  time.advance(1)
  await delay(20)
  t.true(header().includes('▶ playing'), header())
  t.false(header().includes('beat'), header())
  app.unmount()
  machine.dispose()
})

test('a start too close to the next bar waits for the one after', (t) => {
  const { machine, output, link, time } = setup()
  // The next bar is at 5.3 on the link, 0.1 s from now: too soon.
  time.advance(0.2)
  machine.play()
  time.advance(2)
  t.true(near(firstKick(output, link), 7.3))
})

test('the count-in comes before the grid bar the pattern starts on', (t) => {
  const { machine, output, link, time } = setup({ countIn: 1 })
  time.advance(1)
  machine.toggleRecord()
  time.advance(4)
  const firstClick = output.played.find((hit) => hit.id === 'click-high')!
  // No room for a bar of clicks before 7.3: clicks from 7.3, the pattern
  // from 9.3.
  t.true(near(heard(firstClick, link), 7.3))
  t.true(near(firstKick(output, link), 9.3))
})

test('hits while waiting for a synced start are not recorded', (t) => {
  const { machine, time } = setup()
  time.advance(1)
  machine.toggleRecord()
  time.advance(0.3)
  machine.padDown(KICK)
  t.false(machine.getState().canUndo)
})

test('a tempo change from another app is taken without sending it back', (t) => {
  const { machine, link } = setup({ role: 'follower' })
  link.changeTempo(140, 'tband')
  t.is(machine.bank.tempo, 140)
  t.deepEqual(link.sent, [])
})

test('a tempo change here goes to the other apps, once', (t) => {
  const leader = setup()
  leader.machine.nudgeTempo(5)
  t.deepEqual(leader.link.sent, [125])
  t.is(leader.link.grid.tempo, 125)
  t.is(leader.machine.bank.tempo, 125)

  const follower = setup({ role: 'follower' })
  follower.machine.setTempo(100)
  follower.time.advance(0.2)
  follower.machine.tapTempo()
  follower.time.advance(0.5)
  follower.machine.tapTempo()
  t.deepEqual(follower.link.sent, [100, 120])
  // The leader's answer is this app's own change: nothing is sent again.
  follower.link.changeTempo(120, SYNC_APP)
  t.deepEqual(follower.link.sent, [100, 120])
  t.is(follower.machine.bank.tempo, 120)
})

test('each bar moves onto the grid when the clocks drift apart', (t) => {
  const { machine, output, link, time } = setup({
    pattern: 'x...x...x...x...',
  })
  time.advance(1)
  machine.play()
  time.advance(1.5)
  // The link's clock gains 12 ms on the output's during the first bar.
  link.offset += 0.012
  time.advance(5)
  const all = kicks(output)
  const bars = all.filter((_, index) => index % 4 === 0)
  t.true(near(heard(bars[0]!, link) - 0.012, 7.3))
  t.true(near(heard(bars[1]!, link), 9.3))
  t.true(near(heard(bars[2]!, link), 11.3))
  // Every beat is played once, in order: three bars less the last beat.
  t.is(all.length, 11)
  for (let index = 1; index < all.length; index++) {
    t.true(all[index]!.time > all[index - 1]!.time)
  }
})

test('after a tempo change part way through a bar, the next bar is on the grid', (t) => {
  const { machine, output, link, time } = setup({
    pattern: 'x...x...x...x...',
  })
  time.advance(1)
  machine.play()
  // Part way through the first bar (heard from 7.3), another app speeds up.
  time.advance(1.25 + 0.7)
  link.changeTempo(150, 'tpiano')
  t.is(machine.bank.tempo, 150)
  time.advance(4)
  const bars = kicks(output).filter((_, index) => index % 4 === 0)
  for (const bar of bars.slice(1)) {
    const beats = ((heard(bar, link) - link.grid.anchor) * 150) / 60
    t.true(near(beats / 4, Math.round(beats / 4)), String(beats))
  }

  t.true(near(heard(bars[2]!, link) - heard(bars[1]!, link), 1.6))
})

test('short and long patterns both keep to bar lines', (t) => {
  for (const pattern of ['x.......', 'x'.padEnd(32, '.')]) {
    const { machine, output, link, time } = setup({ pattern })
    time.advance(1)
    machine.play()
    time.advance(1.5)
    link.offset -= 0.008
    time.advance(10)
    const lines = kicks(output)
      .map((hit) => heard(hit, link))
      .filter((at) => at > 9)
    t.true(lines.length >= 2)
    for (const at of lines) {
      // A loop of half a bar starts half way through a bar too.
      const bars = (at - 5.3) / barSeconds(link.grid)
      t.true(near(bars * 2, Math.round(bars * 2)), `${pattern}: ${at}`)
    }
  }
})

test('the status says who leads and who is linked, and quitting closes the link', (t) => {
  const { machine, link } = setup()
  t.is(machine.getState().sync?.[0], 'Sync: leading, no other apps yet')
  link.apps = [SYNC_APP, 'tband', 'tpiano']
  link.emit({ grid: link.grid, reason: 'apps' })
  // It doesn't list itself among the others.
  t.is(machine.getState().sync?.[0], 'Sync: leading (tband, tpiano)')

  const follower = setup({ role: 'follower' })
  follower.link.role = 'leader'
  follower.link.apps = [SYNC_APP]
  follower.link.emit({ grid: follower.link.grid, reason: 'leader' })
  t.is(
    follower.machine.getState().sync?.[0],
    'Sync: leading, no other apps yet'
  )

  machine.dispose()
  t.true(link.closed)
  t.is(link.listening, 0)
})

test('the sync status shows where messages go, and fits the narrowest window', async (t) => {
  const { machine } = setup()
  const app = render(
    <App machine={machine} outputName="test" outputKind="silent" />
  )
  await new Promise((resolve) => {
    setTimeout(resolve, 20)
  })
  const lines = (app.lastFrame() ?? '').split('\n')
  t.true(lines.some((line) => line.includes('Sync: leading, no other')))
  const fits = (choices: readonly string[] | undefined) =>
    choices?.some((text) => text.length <= MIN_COLUMNS - 2)
  t.true(fits(machine.getState().sync))
  t.true(fits(setup({ role: 'follower' }).machine.getState().sync))
  app.stdin.write('?')
  // The notes are on the help's last page.
  app.stdin.write('\u{1B}[6~'.repeat(5))
  await new Promise((resolve) => {
    setTimeout(resolve, 20)
  })
  const help = (app.lastFrame() ?? '').split('\n')
  t.deepEqual(
    help.filter((line) => line.includes('Sync:')).map((line) => line.trim()),
    ['Sync: leading, no other apps yet; tempo changes reach every app']
  )
  app.stdin.write('?')
  machine.showMessage('Count-in off')
  await new Promise((resolve) => {
    setTimeout(resolve, 20)
  })
  t.false((app.lastFrame() ?? '').includes('Sync:'))
  app.unmount()
})

test('without a link nothing waits for a grid', (t) => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock, 0.05)
  const machine = new DrumMachine({
    output,
    bank: kickEvery('x...............')({ ...createBank(), tempo: 120 }),
    timers: time.timers,
    lookahead: 0.1,
  })
  time.advance(1)
  machine.play()
  t.is(machine.getState().barWait, undefined)
  t.is(playLabel(machine), '▶ playing')
  time.advance(0.1)
  t.true(near(kicks(output)[0]!.time, 1.03))
  t.is(machine.getState().sync, undefined)
})

test('without a link play never shows a countdown, even with a count-in', (t) => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock, 0.05)
  const machine = new DrumMachine({
    output,
    bank: kickEvery('x...............')({ ...createBank(), tempo: 120 }),
    timers: time.timers,
    lookahead: 0.1,
    countIn: 1,
  })
  const labels = new Set<string>()
  time.advance(1)
  machine.toggleRecord()
  for (let index = 0; index < 40; index++) {
    t.is(machine.getState().barWait, undefined)
    labels.add(playLabel(machine))
    time.advance(0.05)
  }

  t.deepEqual([...labels], ['▶ playing'])
})

test('a synced start leaves room to get ready and for the count-in', (t) => {
  const grid = { tempo: 120, beatsPerBar: 4, anchor: 1 }
  t.is(syncedStart(grid, 2.95, 0, 0.1), 5)
  t.is(syncedStart(grid, 2.5, 2, 0.1), 3)
})

test('bar lines snap to the nearest grid bar', (t) => {
  const grid = { tempo: 120, beatsPerBar: 4, anchor: 1 }
  t.is(alignBar(grid, 4.98, 4), 5)
  t.is(alignBar(grid, 5.9, 4), 5)
  t.is(alignBar(grid, 6.1, 4), 7)
  // In 3/4 the bars of four beats sit on beats.
  t.is(alignBar({ ...grid, beatsPerBar: 3 }, 5.7, 4), 5.5)
})

test('the transport lets bars after the first follow another clock', (t) => {
  const time = new FakeTime()
  const steps: Array<[number, number]> = []
  const asked: number[] = []
  const transport = new Transport({
    clock: time.clock,
    timers: time.timers,
    tempo: 120,
    lookahead: 0.1,
    onStep(index, at) {
      steps.push([index, at])
    },
    alignBar(at) {
      asked.push(at)
      return at + 0.01
    },
  })
  transport.start(0)
  time.advance(4.1)
  t.deepEqual(
    asked.map((at) => Math.round(at * 1000)),
    [2000, 4010]
  )
  t.true(near(steps.find(([index]) => index === 16)![1], 2.01))
  t.true(near(steps.find(([index]) => index === 17)![1], 2.135))
  t.is(new Set(steps.map(([index]) => index)).size, steps.length)
  transport.stop()
})

test('realigning moves the next step, never before the one ahead of it', (t) => {
  const time = new FakeTime()
  const steps: number[] = []
  let shift = 0
  const transport = new Transport({
    clock: time.clock,
    timers: time.timers,
    tempo: 120,
    lookahead: 0.1,
    onStep(_index, at) {
      steps.push(at)
    },
    alignBar: (at) => at + shift,
  })
  transport.start(0)
  time.advance(0.5)
  const before = steps.length
  shift = 0.02
  transport.realign()
  time.advance(0.3)
  t.true(near(steps[before]! - steps[before - 1]!, 0.145))
  // Asked to go a whole step back, it keeps a quarter step after the last.
  shift = -0.125
  transport.realign()
  time.advance(0.3)
  const gaps = steps.slice(1).map((at, index) => at - steps[index]!)
  t.true(gaps.every((gap) => gap >= 0.125 / 4 - 1e-9))
  transport.stop()
})
