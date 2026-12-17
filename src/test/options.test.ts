import test from 'ava'
import { latencyProblem, MAX_LATENCY } from '@gfargo/tsoundkit/settings'
import { checkWholeNumber, countInReason, flagProblem } from '../options.js'

test('whole-number flags reject fractions, NaN and values out of range', (t) => {
  t.is(checkWholeNumber('pattern', undefined, 1, 8), undefined)
  t.is(checkWholeNumber('pattern', 3, 1, 8), undefined)
  t.truthy(checkWholeNumber('pattern', 2.5, 1, 8))
  t.truthy(checkWholeNumber('pattern', NaN, 1, 8))
  t.truthy(checkWholeNumber('pattern', 0, 1, 8))
  t.truthy(checkWholeNumber('pattern', 9, 1, 8))
  t.truthy(checkWholeNumber('loops', -3, 1))
  t.is(checkWholeNumber('loops', 4, 1), undefined)
})

test('whole-number flags and the count-in say what they take in the shared words', (t) => {
  t.is(
    checkWholeNumber('pattern', 9, 1, 8),
    '--pattern must be a whole number from 1 to 8'
  )
  t.is(
    checkWholeNumber('loops', -3, 1),
    '--loops must be a whole number from 1 up'
  )
  t.is(countInReason(1), undefined)
  t.is(countInReason(0.5), 'must be a whole number of bars from 0 to 2')
  t.is(
    flagProblem('count-in', 3, countInReason),
    '--count-in must be a whole number of bars from 0 to 2'
  )
  t.is(flagProblem('count-in', undefined, countInReason), undefined)
})

test('--latency takes 0 to 2 seconds, as in the other apps', (t) => {
  t.is(MAX_LATENCY, 2)
  t.is(latencyProblem(undefined), undefined)
  t.is(latencyProblem(0), undefined)
  t.is(latencyProblem(0.12), undefined)
  t.is(latencyProblem(2), undefined)
  for (const latency of [-0.1, NaN, 2.5, 60]) {
    t.is(
      latencyProblem(latency),
      '--latency must be a number of seconds from 0 to 2'
    )
  }
})
