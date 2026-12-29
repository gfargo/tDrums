import test from 'ava'
import { controllerShow } from '../lights.js'

const stopped = {
  playing: false,
  recording: false,
  countingIn: undefined,
  muted: false,
  kitName: 'Boom Bap',
}

test('the controller says what the machine is doing', (t) => {
  const line = (state: Partial<Parameters<typeof controllerShow>[0]>) =>
    controllerShow({ ...stopped, ...state }).screen?.[1]
  t.is(line({}), 'Boom Bap')
  t.is(line({ recording: true }), 'Boom Bap', 'only armed')
  t.is(line({ playing: true }), '> playing')
  t.is(line({ playing: true, recording: true }), '* RECORDING')
  t.is(line({ playing: true, countingIn: 3 }), 'count-in')
})

test('every pad that plays a drum has its color', (t) => {
  const { pads } = controllerShow(stopped)
  t.is(pads?.get(36), 'red')
  // The electric snare plays the snare too.
  t.is(pads?.get(40), pads?.get(38))
  t.is(pads?.get(127), undefined)
})
