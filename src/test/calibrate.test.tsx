import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import {
  Calibration,
  CALIBRATION_TEMPO,
  COUNTED_CLICKS,
  LEAD_IN_CLICKS,
} from '../calibrate.js'
import { createStreamOutput } from '../audio/output.js'
import Calibrate from '../ui/calibrate.js'
import { FakeTime, fakeSink, RecordingOutput } from './helpers.js'

const BEAT = 60 / CALIBRATION_TEMPO

const delay = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const setup = (latency = 0, mixDelay = 0) => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock, latency, { mixDelay })
  const saved: number[] = []
  const calibration = new Calibration({
    output,
    timers: time.timers,
    save(measured) {
      saved.push(measured)
      return 'Saved as the latency in settings.json'
    },
  })
  return { time, output, calibration, saved }
}

/**
Tap along to every counted click, `lag` seconds after each was scheduled.
*/
const tapAlong = (
  { time, output, calibration }: ReturnType<typeof setup>,
  lag: number,
  taps = COUNTED_CLICKS
) => {
  const clicks = output.played.map((hit) => hit.time)
  for (const click of clicks.slice(LEAD_IN_CLICKS, LEAD_IN_CLICKS + taps)) {
    time.advance(click + lag - time.time)
    calibration.tap()
  }

  time.advance(clicks.at(-1)! + 2 * BEAT - time.time)
}

test('the check plays a few bars of clicks, the first of each bar high', (t) => {
  const { output, calibration } = setup()
  calibration.start()
  t.is(output.played.length, LEAD_IN_CLICKS + COUNTED_CLICKS)
  t.is(output.played[0]!.id, 'click-high')
  t.is(output.played[1]!.id, 'click-low')
  t.is(output.played[4]!.id, 'click-high')
  const gaps = output.played
    .slice(1)
    .map((hit, index) => hit.time - output.played[index]!.time)
  t.true(gaps.every((gap) => Math.abs(gap - BEAT) < 1e-9))
  // Short: four bars, about eleven seconds.
  t.true(output.played.at(-1)!.time - output.played[0]!.time < 11)
})

test('taps a steady 70 ms behind the clicks measure 70 ms', (t) => {
  const context = setup()
  const { calibration } = context
  calibration.start()
  t.is(calibration.getState().phase, 'listen')
  tapAlong(context, 0.07)
  const { phase, result, taps } = calibration.getState()
  t.is(phase, 'done')
  t.is(taps, COUNTED_CLICKS)
  t.true(result?.ok)
  t.is(result?.ok ? result.latency : undefined, 0.07)
})

test('the time clicks spend in the limiter is taken off what is saved', (t) => {
  const context = setup(0, 0.0016)
  context.calibration.start()
  tapAlong(context, 0.07)
  const { result } = context.calibration.getState()
  t.is(result?.ok ? result.latency : undefined, 0.068)
  t.deepEqual(context.saved, [0.068])
})

test("a saved check is the player's own delay, whatever the stream's lead", (t) => {
  for (const lead of [0.04, 0.15]) {
    const time = new FakeTime()
    const output = createStreamOutput({
      name: 'test',
      sink: fakeSink().sink,
      clock: time.clock,
      timers: time.timers,
      lead,
      sinkLatency: 0.05,
    })
    const clicks: number[] = []
    const play = output.play.bind(output)
    output.play = (id, at, options) => {
      clicks.push(at)
      play(id, at, options)
    }

    const saved: number[] = []
    const calibration = new Calibration({
      output,
      timers: time.timers,
      save(measured) {
        saved.push(measured)
        return ''
      },
    })
    calibration.start()
    // Tap as each click is heard: after the limiter and the player's 50 ms.
    for (const click of clicks.slice(LEAD_IN_CLICKS)) {
      time.advance(click + output.mixDelay + 0.05 - output.now())
      calibration.tap()
    }

    time.advance(2 * BEAT)
    t.deepEqual(saved, [0.05], `lead ${lead}`)
    output.close()
  }
})

test('too few taps say so instead of giving a number', (t) => {
  const context = setup()
  context.calibration.start()
  tapAlong(context, 0.05, 3)
  const { result } = context.calibration.getState()
  t.false(result?.ok)
  t.regex(result?.ok === false ? result.problem : '', /Only 3 taps/v)
})

test('taps during the lead-in are not counted', (t) => {
  const { time, calibration } = setup()
  calibration.start()
  time.advance(1)
  calibration.tap()
  t.is(calibration.getState().taps, 0)
  t.is(calibration.getState().phase, 'listen')
  time.advance(LEAD_IN_CLICKS * BEAT)
  t.is(calibration.getState().phase, 'tap')
})

test('the screen shows the result and saves it', async (t) => {
  const context = setup()
  const { saved } = context
  const done: Array<number | undefined> = []
  const screen = render(
    <Calibrate
      calibration={context.calibration}
      onDone={(latency) => {
        done.push(latency)
      }}
      onQuit={() => undefined}
    />
  )
  await delay(50)
  t.regex(screen.lastFrame() ?? '', /Listen to the first 4 clicks/v)
  tapAlong(context, 0.08)
  await delay(50)
  const frame = screen.lastFrame() ?? ''
  t.regex(frame, /Measured 80 ms from 12 taps/v)
  t.regex(frame, /Saved as the latency in settings\.json/v)
  t.deepEqual(saved, [0.08])
  screen.stdin.write('\r')
  await delay(50)
  t.deepEqual(done, [0.08])
  screen.unmount()
})

test('a failed check saves nothing and can be tried again', async (t) => {
  const context = setup()
  const { saved } = context
  const screen = render(
    <Calibrate
      calibration={context.calibration}
      onDone={() => undefined}
      onQuit={() => undefined}
    />
  )
  await delay(50)
  // Space taps, but only twice.
  const clicks = context.output.played.map((hit) => hit.time)
  for (const click of clicks.slice(LEAD_IN_CLICKS, LEAD_IN_CLICKS + 2)) {
    context.time.advance(click + 0.05 - context.time.time)
    screen.stdin.write(' ')
    // eslint-disable-next-line no-await-in-loop
    await delay(20)
  }

  context.time.advance(clicks.at(-1)! + 2 * BEAT - context.time.time)
  await delay(50)
  const frame = screen.lastFrame() ?? ''
  t.regex(frame, /Only 2 taps landed near a click/v)
  t.regex(frame, /Nothing was saved/v)
  t.deepEqual(saved, [])
  screen.stdin.write('r')
  await delay(50)
  t.is(context.calibration.getState().phase, 'listen')
  t.regex(screen.lastFrame() ?? '', /Listen to the first 4 clicks/v)
  screen.unmount()
})

test('two taps in one read count as two', async (t) => {
  const context = setup()
  const screen = render(
    <Calibrate
      calibration={context.calibration}
      onDone={() => undefined}
      onQuit={() => undefined}
    />
  )
  await delay(50)
  const clicks = context.output.played.map((hit) => hit.time)
  for (const click of clicks.slice(LEAD_IN_CLICKS, LEAD_IN_CLICKS + 6)) {
    context.time.advance(click + 0.05 - context.time.time)
    // A pad key and Space, typed together.
    screen.stdin.write('z ')
    // eslint-disable-next-line no-await-in-loop
    await delay(20)
  }

  t.is(context.calibration.getState().taps, 12)
  screen.unmount()
})
