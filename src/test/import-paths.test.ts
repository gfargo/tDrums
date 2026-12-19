import test from 'ava'
import * as shared from '@gfargo/tsoundkit/drums'
import * as kits from '../drums/kits.js'
import * as pads from '../drums/pads.js'
import * as sounds from '../drums/sounds.js'
import * as synth from '../drums/synth.js'

// The site's in-browser demo imports dist/drums/sounds.js and
// dist/drums/kits.js, so they stay, as re-exports of tSoundKit's.

test('drums/kits.js re-exports the shared kits, Circuit first', (t) => {
  t.is(kits.KITS, shared.KITS)
  t.is(kits.findKit, shared.findKit)
  t.is(kits.KITS[0]!.name, 'Circuit')
  t.deepEqual(
    kits.KITS.map((kit) => kit.name),
    ['Circuit', 'Studio', 'Dusty', 'Boom', 'Brush', 'Clank', 'Chip', 'Hand']
  )
  t.is(kits.findKit('hand')?.name, 'Hand')
})

test('drums/sounds.js re-exports the shared sounds, and a kit renders from it', (t) => {
  t.is(sounds.kitSounds, shared.kitSounds)
  t.is(sounds.loadSample, shared.loadSample)
  t.is(sounds.MAX_SAMPLE_SECONDS, shared.MAX_SAMPLE_SECONDS)
  const set = sounds.kitSounds(kits.KITS[0]!)
  t.is(set.name, 'Circuit')
  t.is(Object.keys(set.sounds).length, 12)
  t.true(set.sounds.kick.length > 0)
})

test('drums/pads.js and drums/synth.js keep their paths too', (t) => {
  t.is(pads.PADS, shared.PADS)
  t.is(pads.PADS.length, 12)
  t.is(synth.synthesize, shared.synthesize)
  t.is(synth.SYNTH_RATE, shared.SYNTH_RATE)
})
