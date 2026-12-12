import test from 'ava'
import { exportFormat, freeExportBase } from '../export.js'

test('only .wav and .mid files are exported', (t) => {
  t.is(exportFormat('beat.wav'), 'wav')
  t.is(exportFormat('Beat.MID'), 'mid')
  t.is(exportFormat('/tmp/x.y/beat.wav'), 'wav')
  t.is(exportFormat('beat.mp3'), undefined)
  t.is(exportFormat('beat'), undefined)
  t.is(exportFormat('beat.wav.txt'), undefined)
})

test('a second export in the same second gets its own name', (t) => {
  const taken = new Set(['a.wav', 'a.mid', 'a-2.mid'])
  const exists = (file: string) => taken.has(file)
  t.is(freeExportBase('b', ['wav', 'mid'], exists), 'b')
  t.is(freeExportBase('a', ['wav', 'mid'], exists), 'a-3')
  t.is(freeExportBase('a', ['wav'], exists), 'a-2')
})
