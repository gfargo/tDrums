import test from 'ava'
import { latencyProblem, MAX_LATENCY } from '@gfargo/tsoundkit/settings'
import { checkWholeNumber } from '../options.js'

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
