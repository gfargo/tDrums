import test from 'ava'
import { LatencyCheck } from '@gfargo/tsoundkit/calibrate'
import { clickSounds } from '@gfargo/tsoundkit/click'
import { FakeTime, RecordingSink } from '@gfargo/tsoundkit/testing'
import { createStreamOutput } from '../audio/output.js'
import { calibrationClock } from '../calibrate.js'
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
