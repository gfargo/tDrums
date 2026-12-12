import test from 'ava'
import { checkSeconds, checkWholeNumber } from '../options.js'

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

test('seconds flags reject negative numbers and NaN', (t) => {
  t.is(checkSeconds('latency', undefined), undefined)
  t.is(checkSeconds('latency', 0.12), undefined)
  t.truthy(checkSeconds('latency', -0.1))
  t.truthy(checkSeconds('latency', NaN))
})
