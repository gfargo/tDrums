import test from 'ava'
import { CHANNELS, Mixer } from '../audio/mixer.js'
import {
  PLAY_HEADROOM,
  READ_HEADROOM,
  StreamOutput,
  type Sink,
} from '../audio/output.js'
import { FakeTime } from './helpers.js'

const ones = (length: number) => new Float32Array(length).fill(1)

test('the mixer plays a sound at its frame, panned', (t) => {
  const mixer = new Mixer(1000, 8, 1)
  mixer.play(ones(4), 2, { pan: -1, gain: 0.5 })
  const out = mixer.render(8)
  t.is(out.length, 8 * CHANNELS)
  // Silent before frame 2.
  t.is(out[0], 0)
  t.is(out[2], 0)
  // Hard left: all in the left channel.
  t.true(out[4]! > 0.4)
  t.is(out[5], 0)
  t.is(mixer.frame, 8)
  t.is(mixer.activeVoices, 0)
})

test('a sound scheduled in the past starts at once', (t) => {
  const mixer = new Mixer(1000, 8, 1)
  mixer.render(10)
  mixer.play(ones(2), 3)
  const out = mixer.render(4)
  t.true(out[0]! > 0)
})

test('a choke group cuts the earlier sound', (t) => {
  const mixer = new Mixer(1000, 8, 1)
  mixer.play(ones(100), 0, { chokeGroup: 'hat' })
  mixer.render(10)
  mixer.play(new Float32Array(100), 10, { chokeGroup: 'hat' })
  const out = mixer.render(50)
  // The open hat fades out within a few milliseconds.
  t.is(out.at(-2), 0)
})

test('the mixer drops the oldest voice when full', (t) => {
  const mixer = new Mixer(1000, 2, 1)
  for (let index = 0; index < 4; index++) {
    mixer.play(ones(1000), 0)
  }

  mixer.render(100)
  t.true(mixer.activeVoices <= 3)
})

const fakeSink = () => {
  const chunks: Uint8Array[] = []
  let full = false
  let drain: (() => void) | undefined
  const ends = { closed: false, finished: false }
  const sink: Sink = {
    write(chunk) {
      chunks.push(chunk)
      return !full
    },
    onDrain(callback) {
      drain = callback
    },
    close() {
      ends.closed = true
    },
    finish() {
      ends.finished = true
    },
  }
  return {
    sink,
    chunks,
    ends,
    frames: () => chunks.reduce((sum, chunk) => sum + chunk.length, 0) / 4,
    fill(value: boolean) {
      full = value
    },
    drain: () => drain?.(),
  }
}

const pcmOf = (chunks: Uint8Array[]): number[] =>
  chunks.flatMap((chunk) => {
    const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength)
    return Array.from(
      { length: chunk.length / 2 },
      (_, index) => view.getInt16(index * 2, true) / 32_768
    )
  })

test('closing while a sound rings fades it to silence instead of cutting it', (t) => {
  const time = new FakeTime()
  const fake = fakeSink()
  const output = new StreamOutput({
    name: 'test',
    sink: fake.sink,
    clock: time.clock,
    timers: time.timers,
  })
  const tone = Float32Array.from(
    { length: 44_100 },
    (_, index) => 0.5 * Math.sin((2 * Math.PI * 440 * index) / 44_100)
  )
  output.load('tone', tone)
  output.play('tone', 0)
  time.advance(0.2)
  output.close()
  t.true(fake.ends.finished, 'the player is left to play the fade')
  t.false(fake.ends.closed)
  const left = pcmOf(fake.chunks).filter((_, index) => index % 2 === 0)
  const tail = left.slice(-1300)
  let jump = 0
  for (let index = 1; index < tail.length; index++) {
    jump = Math.max(jump, Math.abs(tail[index]! - tail[index - 1]!))
  }

  // The tone moves at most about 0.03 a sample: nothing jumps further, and
  // the stream ends in silence.
  t.true(jump < 0.04, String(jump))
  t.true(Math.abs(left.at(-1)!) < 0.002, String(left.at(-1)))
})

test('closing a player that has stopped taking audio stops it at once', (t) => {
  const time = new FakeTime()
  const fake = fakeSink()
  const output = new StreamOutput({
    name: 'test',
    sink: fake.sink,
    clock: time.clock,
    timers: time.timers,
  })
  fake.fill(true)
  time.advance(0.05)
  output.close()
  t.true(fake.ends.closed)
  t.false(fake.ends.finished)
})

test('loud hits stay under full scale without being clipped', (t) => {
  const time = new FakeTime()
  const fake = fakeSink()
  const output = new StreamOutput({
    name: 'test',
    sink: fake.sink,
    clock: time.clock,
    timers: time.timers,
  })
  // Eight hits at once: about four times full scale before limiting.
  output.load('boom', new Float32Array(4410).fill(0.5))
  for (let hit = 0; hit < 8; hit++) {
    output.play('boom', 0.1)
  }

  time.advance(0.3)
  const peak = Math.max(...pcmOf(fake.chunks).map((value) => Math.abs(value)))
  t.true(peak <= 0.9, String(peak))
  t.true(peak > 0.85, String(peak))
  output.close()
})

test('a pad hit at any moment between pumps sounds one lead later', (t) => {
  const time = new FakeTime()
  const fake = fakeSink()
  const output = new StreamOutput({
    name: 'test',
    sink: fake.sink,
    clock: time.clock,
    timers: time.timers,
    sampleRate: 1000,
    lead: 0.04,
  })
  output.load('beep', ones(5))
  const delays: number[] = []
  time.advance(0.1)
  for (let hit = 0; hit < 12; hit++) {
    time.advance((hit % 5) * 0.001)
    const hitAt = output.now()
    const from = fake.frames()
    output.play('beep', hitAt)
    time.advance(0.08)
    const left = pcmOf(fake.chunks).filter((_, index) => index % 2 === 0)
    const start = left.findIndex((value, index) => index >= from && value !== 0)
    delays.push(start / 1000 - hitAt)
  }

  t.true(Math.max(...delays) - Math.min(...delays) <= 0.0011, String(delays))
  output.close()
})

test('the stream output keeps a small lead of audio', (t) => {
  const time = new FakeTime()
  const fake = fakeSink()
  const output = new StreamOutput({
    name: 'test',
    sink: fake.sink,
    clock: time.clock,
    timers: time.timers,
    sampleRate: 1000,
    lead: 0.04,
  })
  t.is(fake.frames(), 40)
  time.advance(0.1)
  // 100 ms of time plus the 40 ms lead.
  t.true(Math.abs(fake.frames() - 140) <= 6)
  t.true(Math.abs(output.now() - 0.1) < 0.001)
  output.close()
})

test('the stream output mixes scheduled sounds at the right frame', (t) => {
  const time = new FakeTime()
  const fake = fakeSink()
  const output = new StreamOutput({
    name: 'test',
    sink: fake.sink,
    clock: time.clock,
    timers: time.timers,
    sampleRate: 1000,
    lead: 0.04,
  })
  output.load('beep', ones(10))
  output.play('beep', 0.1)
  time.advance(0.2)
  const all = new Uint8Array(fake.frames() * 4)
  let offset = 0
  for (const chunk of fake.chunks) {
    all.set(chunk, offset)
    offset += chunk.length
  }

  const view = new DataView(all.buffer)
  let firstLoud: number | undefined
  for (let frame = 0; frame < fake.frames(); frame++) {
    if (view.getInt16(frame * 4, true) !== 0) {
      firstLoud = frame
      break
    }
  }

  // Plus the frames the limiter looks ahead.
  t.is(firstLoud, 100 + output.limiterDelay)
  output.close()
})

test('the stream output waits when the player is full', (t) => {
  const time = new FakeTime()
  const fake = fakeSink()
  const output = new StreamOutput({
    name: 'test',
    sink: fake.sink,
    clock: time.clock,
    timers: time.timers,
    sampleRate: 1000,
  })
  fake.fill(true)
  time.advance(0.02)
  const before = fake.frames()
  time.advance(0.1)
  t.is(fake.frames(), before)
  fake.fill(false)
  fake.drain()
  time.advance(0.01)
  t.true(fake.frames() > before)
  output.close()
})

const streamOutput = () => {
  const time = new FakeTime()
  const fake = fakeSink()
  const output = new StreamOutput({
    name: 'test',
    sink: fake.sink,
    clock: time.clock,
    timers: time.timers,
    sampleRate: 1000,
    lead: 0.04,
  })
  output.load('beep', ones(10))
  const firstLoud = () => {
    let offset = 0
    for (const chunk of fake.chunks) {
      const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.length)
      for (let index = 0; index < chunk.length; index += 4) {
        if (view.getInt16(index, true) !== 0) {
          return offset + index / 4
        }
      }

      offset += chunk.length / 4
    }

    return undefined
  }

  return { time, fake, output, firstLoud }
}

test('a player that starts reading late does not leave every hit late', (t) => {
  const { time, fake, output, firstLoud } = streamOutput()
  // A second of audio goes out, but the player has only read a fifth of it.
  time.advance(1)
  output.syncToPlayer({ readSeconds: 0.2 })
  t.true(Math.abs(output.now() - (0.2 + READ_HEADROOM)) < 1e-9)
  // Nothing more goes out until the player has caught up.
  const written = fake.frames()
  time.advance(0.5)
  t.is(fake.frames(), written)
  time.advance(0.5)
  // From then on the stream stays a little ahead of the player.
  output.syncToPlayer({ readSeconds: 1.2 })
  const pressedAt = output.now()
  output.play('beep', pressedAt)
  time.advance(0.1)
  const delay = firstLoud()! / 1000 - pressedAt
  t.true(delay >= -0.001, `${delay}`)
  t.true(delay <= 0.04 + 0.001, `${delay}`)
  output.close()
})

test('a player with an empty queue gets the next lead of audio at once', (t) => {
  const { time, fake, output } = streamOutput()
  time.advance(1)
  // The player says its queue is empty: it has read everything written.
  output.syncToPlayer({ queuedBytes: 0 })
  t.true(Math.abs(output.now() - fake.frames() / 1000) < 1e-9)
  // A full queue reads as the player being that far behind.
  output.syncToPlayer({ queuedBytes: 1000 * 4 * 0.5 })
  t.true(Math.abs(output.now() - (fake.frames() / 1000 - 0.5)) < 1e-9)
  output.close()
})

test('small differences from the player leave the clock alone', (t) => {
  const { time, output } = streamOutput()
  time.advance(1)
  const before = output.now()
  const inStep = before - READ_HEADROOM
  output.syncToPlayer({ readSeconds: inStep - 0.04 })
  output.syncToPlayer({ readSeconds: inStep + 0.01 })
  t.is(output.now(), before)
  // A player short of audio is caught up at once, a real pile-up drained.
  output.syncToPlayer({ readSeconds: inStep + 0.05 })
  t.true(Math.abs(output.now() - (before + 0.05)) < 1e-9)
  output.syncToPlayer({ readSeconds: inStep - 0.2 })
  t.true(Math.abs(output.now() - (before - 0.2)) < 1e-9)
  output.close()
})

test('a player that reports what it is playing gets headroom past it', (t) => {
  const { time, fake, output } = streamOutput()
  time.advance(1)
  // The player is 0.5 s in, with half a second queued up behind it.
  output.syncToPlayer({ playingSeconds: 0.5 })
  t.true(Math.abs(output.now() - (0.5 + PLAY_HEADROOM)) < 1e-9)
  const written = fake.frames()
  time.advance(0.3)
  t.is(fake.frames(), written)
  time.advance(0.2)
  t.true(fake.frames() > written)
  output.close()
})
