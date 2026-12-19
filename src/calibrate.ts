import type { CalibrationClock } from '@gfargo/tsoundkit/calibrate'
import { clickSounds } from '@gfargo/tsoundkit/click'
import type { AudioOutput } from './audio/output.js'
import { trackForKey } from './drums/pads.js'
import { SYNTH_RATE } from './drums/synth.js'

/**
The words and taps tDrums gives the latency check screen: Space or any pad
key taps.
*/
export const calibrationWording = {
  app: 'tDrums',
  tapKeys: 'Space (or any pad key)',
  isTap: (press: { name?: string; char: string }) =>
    press.name === 'space' ||
    (press.name === undefined && trackForKey(press.char) !== undefined),
  unavailable:
    'The latency check needs a streaming player such as SoX; see tdrums --help.',
}

/**
The clock the latency check (`--calibrate`) runs on: the shared click,
loaded into the output, played at each time, and taps read with the time
the clicks spend inside tDrums (the limiter) left out, since the stream
adds that again on top of the saved latency.
*/
export const calibrationClock = (output: AudioOutput): CalibrationClock => {
  const clicks = clickSounds(SYNTH_RATE)
  output.load('click-high', clicks.high)
  output.load('click-low', clicks.low)
  return {
    now: () => output.now() - output.mixDelay,
    click(time, accent) {
      output.play(accent ? 'click-high' : 'click-low', time)
    },
    cancel() {
      output.cancelScheduled()
    },
  }
}
