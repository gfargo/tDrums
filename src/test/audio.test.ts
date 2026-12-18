import test from 'ava'
import { CHANNELS, Mixer } from '../audio/mixer.js'
import { createStreamOutput } from '../audio/output.js'
import { FakeTime, fakeSink, pcmOf } from './helpers.js'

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

test("voices already over by a new sound's start leave room for it", (t) => {
  const mixer = new Mixer(1000, 2, 1)
  mixer.play(ones(1000), 0)
  // Queued ahead, but finished before the next sound starts.
  mixer.play(ones(10), 0)
  mixer.play(ones(10), 20)
  mixer.play(ones(10), 100)
  const mixed = mixer.render(500)
  // The long sound plays on, not faded out.
  t.true(Math.abs(mixed[400 * 2]! - Math.SQRT1_2) < 1e-6)
})

test('closing while a sound rings fades it to silence instead of cutting it', (t) => {
  const time = new FakeTime()
  const fake = fakeSink()
  const output = createStreamOutput({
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

test('loud hits stay under full scale without being clipped', (t) => {
  const time = new FakeTime()
  const fake = fakeSink()
  const output = createStreamOutput({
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
  // The limiter also keeps the wave between samples under its ceiling, and
  // the hard edges of these blocks overshoot there, so the samples sit a
  // little lower than the ceiling.
  t.true(peak > 0.8, String(peak))
  output.close()
})

test('a pad hit at any moment between pumps sounds one lead later', (t) => {
  const time = new FakeTime()
  const fake = fakeSink()
  const output = createStreamOutput({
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

test('cancelling drops sounds yet to start and lets ringing ones ring', (t) => {
  const mixer = new Mixer(1000, 8, 1)
  mixer.play(ones(100), 0)
  mixer.render(10)
  mixer.play(ones(10), 50)
  mixer.cancelScheduled()
  t.is(mixer.activeVoices, 1)
  const out = mixer.render(90)
  const centre = (frame: number) =>
    Math.abs(out[(frame - 10) * CHANNELS]! - Math.SQRT1_2) < 1e-6
  t.true(centre(30))
  // Only the first sound: the second would have doubled it.
  t.true(centre(55))
})

test('the stream output mixes scheduled sounds at the right frame', (t) => {
  const time = new FakeTime()
  const fake = fakeSink()
  const output = createStreamOutput({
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

test('the stream output chokes a ringing sound at its time', (t) => {
  const time = new FakeTime()
  const fake = fakeSink()
  const output = createStreamOutput({
    name: 'test',
    sink: fake.sink,
    clock: time.clock,
    timers: time.timers,
    sampleRate: 1000,
    lead: 0.04,
  })
  output.load('openHat', new Float32Array(500).fill(0.5))
  output.play('openHat', 0.1, { chokeGroup: 'hat' })
  output.choke('hat', 0.2)
  time.advance(0.4)
  const left = pcmOf(fake.chunks).filter((_, index) => index % 2 === 0)
  const delay = output.limiterDelay
  t.not(left[150 + delay], 0)
  // Gone a few milliseconds after the choke, where it would still ring.
  t.is(left[210 + delay], 0)
  t.is(left[300 + delay], 0)
  output.close()
})

test('the metronome and count-in clicks reach the player but not tFx', (t) => {
  const time = new FakeTime()
  const fake = fakeSink()
  const sent: Float32Array[] = []
  const output = createStreamOutput({
    name: 'test',
    sink: fake.sink,
    clock: time.clock,
    timers: time.timers,
    fxSink: {
      linked: true,
      send(_time, audio) {
        sent.push(audio)
        return true
      },
      close() {
        // Nothing to close.
      },
    },
  })
  output.load('click-high', new Float32Array(441).fill(0.5))
  output.play('click-high', 0.05)
  time.advance(0.2)
  const loudest = (samples: Iterable<number>) =>
    Math.max(0, ...[...samples].map((value) => Math.abs(value)))
  t.true(loudest(pcmOf(fake.chunks)) > 0.1, 'the player hears the click')
  t.true(sent.length > 0, 'tFx is sent the mix')
  t.is(loudest(sent.flatMap((block) => [...block])), 0)
  // A drum goes to both.
  output.load('kick', new Float32Array(441).fill(0.5))
  output.play('kick', 0.25)
  time.advance(0.2)
  t.true(loudest(sent.flatMap((block) => [...block])) > 0.1)
  output.close()
})
