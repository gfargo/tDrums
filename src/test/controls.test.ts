import test from 'ava'
import type { KeyName } from '@gfargo/tsoundkit/keys'
import { FakeTime } from '@gfargo/tsoundkit/testing'
import { createBank } from '../bank.js'
import { DrumMachine } from '../machine.js'
import { Controls } from '../ui/controls.js'
import { RecordingOutput } from './helpers.js'

test('after Esc, a pad whose release was lost plays on the next tap', (t) => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock, 0)
  const machine = new DrumMachine({
    output,
    bank: { ...createBank(), tempo: 120 },
    timers: time.timers,
  })
  const controls = new Controls({ machine })
  const key = (char: string, type: 'press' | 'release', name?: KeyName) => {
    controls.handle({
      char,
      name,
      shift: false,
      ctrl: false,
      meta: false,
      type,
    })
  }

  // The kick goes down, and its release never arrives.
  key('z', 'press')
  key('', 'press', 'escape')
  const before = output.ids().length
  key('z', 'press')
  key('z', 'release')
  t.deepEqual(output.ids().slice(before), ['kick'])
})
