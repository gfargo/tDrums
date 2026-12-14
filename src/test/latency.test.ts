import test from 'ava'
import { createBank } from '../bank.js'
import { createStreamOutput, SAMPLE_RATE } from '../audio/output.js'
import { PADS } from '../drums/pads.js'
import { DrumMachine } from '../machine.js'
import { getStep, patternFromText } from '../sequencer/pattern.js'
import { FakeTime, fakeSink, pcmOf } from './helpers.js'

const KICK = PADS.findIndex((pad) => pad.id === 'kick')
const SNARE = PADS.findIndex((pad) => pad.id === 'snare')
const CLAP = PADS.findIndex((pad) => pad.id === 'clap')
const RIM = PADS.findIndex((pad) => pad.id === 'rim')

/**
The player's own delay: it plays what it's sent in real time from its first
write, and is heard this long after.
*/
const PLAYER = 0.05

/**
A drum machine streaming to a fake player through a real stream with a 40 ms
lead, at 120 BPM (125 ms steps), with only a kick on step 4.
*/
const setup = (lead = 0.04) => {
  const time = new FakeTime()
  const fake = fakeSink()
  const output = createStreamOutput({
    name: 'test',
    sink: fake.sink,
    clock: time.clock,
    timers: time.timers,
    lead,
    sinkLatency: PLAYER,
  })
  const pattern = patternFromText(
    PADS.length,
    { [KICK]: '....x...........' },
    16
  )
  const machine = new DrumMachine({
    output,
    bank: {
      ...createBank(),
      tempo: 120,
      current: 0,
      patterns: createBank().patterns.with(0, pattern),
    },
    timers: time.timers,
    // Steps go to the stream before it mixes them.
    lookahead: lead + 0.06,
    countIn: 0,
  })
  return { time, fake, output, machine }
}

/**
When the first sound sent to the player is heard, on the output's clock: the
player started with the stream, so frame f of what it was sent is heard at
f / rate plus its own delay.
*/
const near = (a: number, b: number) => Math.abs(a - b) < 1e-9

const firstHeard = (chunks: Uint8Array[]): number | undefined => {
  const index = pcmOf(chunks).findIndex((value) => Math.abs(value) > 1e-4)
  return index === -1 ? undefined : Math.floor(index / 2) / SAMPLE_RATE + PLAYER
}

/**
Play until the kick on step 4 has been sent to the player, and say when it
will be heard.
*/
const untilKickKnown = (
  time: FakeTime,
  fake: ReturnType<typeof fakeSink>
): number => {
  for (let tries = 0; tries < 400; tries++) {
    time.advance(0.005)
    const heard = firstHeard(fake.chunks)
    if (heard !== undefined) {
      return heard
    }
  }

  throw new Error('The kick never played')
}

for (const lead of [0.04, 0.15]) {
  test(`hits played along with a heard step land on it (lead ${lead * 1000} ms)`, (t) => {
    const { time, fake, output, machine } = setup(lead)
    machine.toggleRecord()
    const heard = untilKickKnown(time, fake)
    t.true(heard > output.now())
    // A little early, on the beat and a little late, as people play.
    for (const [track, offset] of [
      [SNARE, -0.04],
      [CLAP, 0],
      [RIM, 0.04],
    ] as const) {
      time.advance(heard + offset - output.now())
      machine.padDown(track)
      machine.padUp(track)
    }

    for (const track of [SNARE, CLAP, RIM]) {
      t.is(getStep(machine.currentPattern, track, 4), 2, PADS[track]!.id)
      t.is(getStep(machine.currentPattern, track, 3), 0, PADS[track]!.id)
    }

    output.close()
  })
}

test('the first two hits are as far apart as their steps', (t) => {
  const time = new FakeTime()
  const output = createStreamOutput({
    name: 'test',
    sink: fakeSink().sink,
    clock: time.clock,
    timers: time.timers,
    lead: 0.04,
  })
  // Where each hit lands in the mix.
  const frames: number[] = []
  const play = output.mixer.play.bind(output.mixer)
  output.mixer.play = (sound, atFrame, options) => {
    frames.push(Math.max(output.mixer.frame, Math.round(atFrame)))
    play(sound, atFrame, options)
  }

  time.advance(1)
  const pattern = patternFromText(PADS.length, { [KICK]: 'x.x' }, 16)
  const machine = new DrumMachine({
    output,
    bank: {
      ...createBank(),
      tempo: 120,
      current: 0,
      patterns: createBank().patterns.with(0, pattern),
    },
    timers: time.timers,
    countIn: 0,
  })
  machine.play()
  time.advance(0.5)
  t.is(frames.length, 2)
  // Two 125 ms steps at 120 BPM.
  t.is(frames[1]! - frames[0]!, SAMPLE_RATE / 4)
  output.close()
})

test('a hit handed to the output just before stop is not heard', (t) => {
  const { time, fake, output, machine } = setup()
  let handed = 0
  const play = output.mixer.play.bind(output.mixer)
  output.mixer.play = (...hit) => {
    handed++
    play(...hit)
  }

  machine.play()
  for (let tries = 0; tries < 200; tries++) {
    time.advance(0.005)
    if (handed > 0) {
      break
    }
  }

  // The kick is on its way, still a lookahead away.
  t.is(handed, 1)
  machine.stop()
  time.advance(1)
  t.is(firstHeard(fake.chunks), undefined)
  output.close()
})

test('the playhead reaches a step as it is heard', (t) => {
  const { time, fake, output, machine } = setup()
  machine.play()
  const heard = untilKickKnown(time, fake)
  time.advance(heard - 0.002 - output.now())
  t.is(machine.getState().step, 3)
  time.advance(0.004)
  t.is(machine.getState().step, 4)
  output.close()
})

test('a pad lights when its hit is heard', (t) => {
  const { time, output, machine } = setup()
  time.advance(0.5)
  machine.padDown(SNARE)
  // A hit by hand waits one lead, then the limiter and the player.
  const heard = output.now() + 0.04 + output.limiterDelay / SAMPLE_RATE + PLAYER
  time.advance(heard - 0.002 - output.now())
  t.false(machine.getState().active.has(SNARE))
  time.advance(0.004)
  t.true(machine.getState().active.has(SNARE))
  output.close()
})

test('the output knows how long a scheduled sound takes to be heard', (t) => {
  const { output } = setup(0.15)
  const heardDelay = output.limiterDelay / SAMPLE_RATE + PLAYER
  const now = output.now()
  t.true(near(output.heardDelay, heardDelay))
  t.true(near(output.latency - output.heardDelay, 0.15))
  t.true(near(output.heardAt(now + 1), now + 1 + heardDelay))
  // Asked for sooner than the lead: it's heard one lead from now.
  t.true(near(output.heardAt(now), now + output.latency))
  output.close()
})
