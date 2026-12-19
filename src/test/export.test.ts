import test from 'ava'
import { exportFormat } from '../export.js'

test('only .wav and .mid files are exported', (t) => {
  t.is(exportFormat('beat.wav'), 'wav')
  t.is(exportFormat('Beat.MID'), 'mid')
  t.is(exportFormat('/tmp/x.y/beat.wav'), 'wav')
  t.is(exportFormat('beat.mp3'), undefined)
  t.is(exportFormat('beat'), undefined)
  t.is(exportFormat('beat.wav.txt'), undefined)
})
