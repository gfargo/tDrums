import fs from 'node:fs'
import path from 'node:path'
import test from 'ava'
import {
  CalibrateScreen,
  LatencyCheck,
  type CalibrationOutcome,
} from '@gfargo/tsoundkit/calibrate'
import { clickSounds } from '@gfargo/tsoundkit/click'
import React from 'react'
import {
  FakeTime,
  RecordingSink,
  shows,
  temporaryFolder,
} from '@gfargo/tsoundkit/testing'
import { renderSized } from '@gfargo/tsoundkit/testing/ink'
import { createStreamOutput } from '../audio/output.js'
import { calibrationClock, calibrationWording } from '../calibrate.js'
import { SYNTH_RATE } from '../drums/synth.js'
import { RecordingOutput } from './helpers.js'

// The check itself, its screen and its keys are tSoundKit's
// (`@gfargo/tsoundkit/calibrate`) and tested there; this is tDrums's clock.

test('the check plays the shared click, the first of each bar high', (t) => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock)
  const check = new LatencyCheck(calibrationClock(output))
  const shared = clickSounds(SYNTH_RATE)
  t.deepEqual(output.sounds.get('click-high'), shared.high)
  t.deepEqual(output.sounds.get('click-low'), shared.low)
  t.is(output.played.length, check.clicks.length)
  t.is(output.played[0]!.id, 'click-high')
  t.is(output.played[1]!.id, 'click-low')
  t.is(output.played[4]!.id, 'click-high')
})

test("a measurement is the player's own delay, whatever the stream's lead", (t) => {
  for (const lead of [0.04, 0.15]) {
    const time = new FakeTime()
    const output = createStreamOutput({
      name: 'test',
      sink: new RecordingSink(),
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

    const check = new LatencyCheck(calibrationClock(output))
    // Tap as each click is heard: after the limiter and the player's 50 ms.
    for (const click of clicks.slice(check.leadIn)) {
      time.advance(click + output.mixDelay + 0.05 - output.now())
      check.tap()
    }

    time.advance(2)
    const result = check.result()
    t.is(result.ok ? result.latency : undefined, 0.05, `lead ${lead}`)
    output.close()
  }
})

const savedLatency = (outcome: CalibrationOutcome) =>
  outcome.quit ? undefined : outcome.latency

const screenFor = (file: string, options: { streaming: boolean }) => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock)
  const outcomes: CalibrationOutcome[] = []
  const check = options.streaming
    ? () => new LatencyCheck(calibrationClock(output), { startIn: 0.1 })
    : undefined
  const app = renderSized(
    <CalibrateScreen
      {...calibrationWording}
      file={file}
      start={check}
      cancel={() => undefined}
      problems={options.streaming ? undefined : ['No streaming player found']}
      onFinish={(outcome) => {
        outcomes.push(outcome)
      }}
    />,
    80,
    24
  )
  return { app, outcomes, time, output }
}

test('with no streaming player the check says so, and Esc leaves without saving', async (t) => {
  const folder = temporaryFolder('tdrums-calibrate-', t)
  const file = path.join(folder, 'settings.json')
  const { app, outcomes } = screenFor(file, { streaming: false })
  t.true(await shows(app.frame, /needs a streaming player such as SoX/v))
  t.regex(app.frame(), /tDrums/v)
  t.regex(app.frame(), /No streaming player found/v)
  await app.press('\u{1B}')
  t.is(outcomes.length, 1)
  t.false(outcomes[0]!.quit)
  t.is(savedLatency(outcomes[0]!), undefined)
  t.false(fs.existsSync(file))
  app.unmount()
})

test('the check saves on Enter only, and Esc skips', async (t) => {
  for (const [key, saved] of [
    ['\r', true],
    ['\u{1B}', false],
  ] as const) {
    const folder = temporaryFolder('tdrums-calibrate-', t)
    const file = path.join(folder, 'settings.json')
    const { app, outcomes, time, output } = screenFor(file, { streaming: true })
    // eslint-disable-next-line no-await-in-loop
    await app.press()
    const clicks = output.played.map((hit) => hit.time)
    // Tap a steady 70 ms behind each click that counts, with Space.
    for (const click of clicks.slice(4)) {
      time.advance(click + 0.07 - time.time)
      // eslint-disable-next-line no-await-in-loop
      await app.press(' ')
    }

    time.advance(3)
    // eslint-disable-next-line no-await-in-loop
    t.true(await shows(app.frame, /Your sound plays 70 ms late/v))
    t.false(fs.existsSync(file), 'nothing is saved before Enter')
    // eslint-disable-next-line no-await-in-loop
    await app.press(key)
    t.is(outcomes.length, 1)
    t.is(savedLatency(outcomes[0]!), saved ? 0.07 : undefined)
    t.is(fs.existsSync(file), saved)
    const written = saved
      ? (JSON.parse(fs.readFileSync(file, 'utf8')) as { latency?: number })
      : {}
    t.is(written.latency, saved ? 0.07 : undefined)

    app.unmount()
  }
})
