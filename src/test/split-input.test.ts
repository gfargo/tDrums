import test from 'ava'
import type { Key } from 'ink'
import { splitInput } from '../ui/split-input.js'

const plain: Key = {
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: false,
  escape: false,
  ctrl: false,
  shift: false,
  tab: false,
  backspace: false,
  delete: false,
  meta: false,
  super: false,
  hyper: false,
  capsLock: false,
  numLock: false,
}

const inputs = (input: string, key: Key = plain) =>
  splitInput(input, key).map(([character, { shift }]) => [character, shift])

test('one key stays as it is', (t) => {
  t.deepEqual(inputs('a'), [['a', false]])
  t.deepEqual(inputs('A', { ...plain, shift: true }), [['A', true]])
})

test('keys that arrived in one read become one key each', (t) => {
  t.deepEqual(inputs('zcv'), [
    ['z', false],
    ['c', false],
    ['v', false],
  ])
})

test('a capital in a run gets Shift, the others do not', (t) => {
  t.deepEqual(inputs('aD;', { ...plain, shift: true }), [
    ['a', false],
    ['D', true],
    [';', false],
  ])
})

test('control characters, Ctrl, Meta and kitty events are left alone', (t) => {
  t.deepEqual(inputs('a\u{1B}b'), [['a\u{1B}b', false]])
  t.is(splitInput('ab', { ...plain, ctrl: true }).length, 1)
  t.is(splitInput('ab', { ...plain, meta: true }).length, 1)
  t.is(splitInput('ab', { ...plain, eventType: 'press' }).length, 1)
})
