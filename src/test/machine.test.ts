import test from 'ava'
import { FakeTime, nextTurn } from '@gfargo/tsoundkit/testing'
import { createBank, type Bank } from '../bank.js'
import { PADS } from '../drums/pads.js'
import { DrumMachine } from '../machine.js'
import {
  createPattern,
  getStep,
  patternFromText,
} from '../sequencer/pattern.js'
import { RecordingOutput } from './helpers.js'

const KICK = PADS.findIndex((pad) => pad.id === 'kick')
const SNARE = PADS.findIndex((pad) => pad.id === 'snare')
const HAT = PADS.findIndex((pad) => pad.name.toLowerCase().includes('hat'))

/**
120 BPM, so a sixteenth step is 125 ms.
*/
const setup = (
  change: (bank: Bank) => Bank = (bank) => bank,
  latency = 0,
  countIn = 0
) => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock, latency)
  const saved: Bank[] = []
  const bank = change({ ...createBank(), tempo: 120 })
  const machine = new DrumMachine({
    output,
    bank,
    timers: time.timers,
    lookahead: 0.1,
    countIn,
    onBankChange(next) {
      saved.push(next)
    },
  })
  return { time, output, machine, saved }
}

const withPattern =
  (rows: Partial<Record<number, string>>) => (bank: Bank) => ({
    ...bank,
    current: 0,
    patterns: bank.patterns.with(0, patternFromText(PADS.length, rows, 8)),
  })

test('loads a sound for every pad and the metronome', (t) => {
  const { output, machine } = setup()
  for (const pad of PADS) {
    t.true(output.sounds.has(pad.id))
  }

  t.true(output.sounds.has('click-high'))
  t.is(machine.getState().kitName, 'Circuit')
})

test('a pad plays at once, accented when asked', (t) => {
  const { output, machine, time } = setup()
  time.advance(1)
  machine.padDown(SNARE)
  machine.padDown(KICK, 3)
  t.deepEqual(output.ids(), ['snare', 'kick'])
  t.is(output.played[0]!.time, 1)
  t.true(output.played[1]!.options.gain! > output.played[0]!.options.gain!)
  t.true(machine.getState().active.has(KICK))
  time.advance(0.2)
  t.false(machine.getState().active.has(KICK))
})

test('the flash setting sets how long a hit lights its pad', (t) => {
  const litFor = (flashSeconds: number | undefined) => {
    const time = new FakeTime()
    const machine = new DrumMachine({
      output: new RecordingOutput(time.clock, 0),
      bank: createBank(),
      timers: time.timers,
      flashSeconds,
    })
    time.advance(1)
    machine.padDown(KICK)
    const lit: number[] = []
    for (const after of [0.05, 0.1, 0.2, 0.3, 0.6]) {
      time.advance(after - (lit.at(-1) ?? 0))
      lit.push(after)
      if (!machine.getState().active.has(KICK)) {
        machine.dispose()
        return after
      }
    }

    machine.dispose()
    return Infinity
  }

  // Unlit at the first look after the flash ends.
  t.is(litFor(undefined), 0.1)
  t.is(litFor(0.25), 0.3)
  // Kept between 0.02 and 0.5 seconds.
  t.is(litFor(0.001), 0.05)
  t.is(litFor(5), 0.6)
})

test('the sequencer plays the pattern in time and loops', (t) => {
  const { output, machine, time } = setup(
    withPattern({ [KICK]: 'x...x...', [SNARE]: '..x.....' })
  )
  machine.play()
  time.advance(2)
  const kicks = output.played.filter((hit) => hit.id === 'kick')
  const start = kicks[0]!.time
  // Kick every 4 steps (0.5 s), snare on step 2 of each 8-step loop.
  t.true(Math.abs(kicks[1]!.time - start - 0.5) < 1e-9)
  const snares = output.played.filter((hit) => hit.id === 'snare')
  t.true(Math.abs(snares[0]!.time - start - 0.25) < 1e-9)
  t.true(Math.abs(snares[1]!.time - start - 1.25) < 1e-9)
  t.true(machine.getState().playing)
  t.not(machine.getState().step, undefined)
  machine.stop()
  const count = output.played.length
  time.advance(1)
  t.is(output.played.length, count)
  t.is(machine.getState().step, undefined)
})

test('muted pads are silent in the pattern', (t) => {
  const { output, machine, time } = setup(withPattern({ [KICK]: 'xxxxxxxx' }))
  machine.toggleMute(KICK)
  machine.play()
  time.advance(1)
  t.false(output.ids().includes('kick'))
})

test('the metronome clicks on each beat', (t) => {
  const { output, machine, time } = setup(withPattern({}))
  machine.toggleMetronome()
  machine.play()
  time.advance(1.05)
  t.deepEqual(output.ids().slice(0, 3), [
    'click-high',
    'click-low',
    'click-high',
  ])
})

test('the click volume sets the metronome, and the count-in a little louder', (t) => {
  const clickGains = (clickVolume: number | undefined) => {
    const time = new FakeTime()
    const output = new RecordingOutput(time.clock, 0)
    const machine = new DrumMachine({
      output,
      bank: withPattern({})({ ...createBank(), tempo: 120 }),
      timers: time.timers,
      lookahead: 0.1,
      countIn: 1,
      clickVolume,
    })
    machine.toggleMetronome()
    // A bar of count-in first, then the pattern with the metronome.
    machine.toggleRecord()
    time.advance(2.6)
    const gains = output.played
      .filter((hit) => hit.id.startsWith('click-'))
      .map((hit) => hit.options?.gain)
    machine.dispose()
    return { countIn: gains[0], metronome: gains.at(-1) }
  }

  t.deepEqual(clickGains(undefined), { countIn: 0.6, metronome: 0.5 })
  const quiet = clickGains(0.2)
  t.is(quiet.metronome, 0.2)
  t.true(Math.abs(quiet.countIn! - 0.24) < 1e-9)
  // The count-in never goes past full volume.
  t.deepEqual(clickGains(1), { countIn: 1, metronome: 1 })
  t.deepEqual(clickGains(0), { countIn: 0, metronome: 0 })
})

test('recording quantizes hits to the nearest step', (t) => {
  const { machine, time } = setup(withPattern({}))
  machine.toggleRecord()
  t.true(machine.getState().playing)
  t.true(machine.getState().recording)
  // The loop starts 30 ms after play; step 2 is at 0.28 s.
  time.advance(0.27)
  machine.padDown(SNARE)
  t.is(getStep(machine.currentPattern, SNARE, 2), 2)
  time.advance(0.2)
  machine.padDown(KICK, 3)
  // 0.47 s is nearest step 4 (0.53 s), which hasn't been scheduled yet.
  t.is(getStep(machine.currentPattern, KICK, 4), 3)
})

test('a hit recorded just before its step is not played twice', (t) => {
  const { output, machine, time } = setup(withPattern({}))
  machine.toggleRecord()
  time.advance(0.47)
  machine.padDown(KICK)
  time.advance(0.2)
  t.is(output.ids().filter((id) => id === 'kick').length, 1)
  // It plays again on the next loop.
  time.advance(1)
  t.is(output.ids().filter((id) => id === 'kick').length, 2)
})

test('a recorded hit that its step does not play skips nothing later', (t) => {
  // 60 BPM: a step is 250 ms and the loop 2 s.
  const { output, machine, time } = setup((bank) => ({
    ...withPattern({})(bank),
    tempo: 60,
  }))
  machine.toggleMute(KICK)
  machine.toggleRecord()
  // Step 4 (1.03 s) hasn't been scheduled yet, and the muted kick won't
  // play there.
  time.advance(0.91)
  machine.padDown(KICK)
  machine.padUp(KICK)
  time.advance(0.5)
  machine.toggleRecord()
  machine.toggleMute(KICK)
  // Both later loops play it.
  time.advance(4)
  const kicks = output.played
    .filter((hit) => hit.id === 'kick' && hit.time > 1)
    .map((hit) => hit.time.toFixed(2))
  t.deepEqual(kicks, ['3.03', '5.03'])
})

test('recording allows for output latency', (t) => {
  const { machine, time } = setup(withPattern({}), 0.1)
  machine.toggleRecord()
  // Heard step 2 (0.28 s) at 0.38 s; the player hits along with it.
  time.advance(0.38)
  machine.padDown(SNARE)
  t.is(getStep(machine.currentPattern, SNARE, 2), 2)
})

test('one undo removes a whole recording take', (t) => {
  const { machine, time } = setup(withPattern({}))
  machine.toggleRecord()
  time.advance(0.03)
  machine.padDown(KICK)
  time.advance(0.25)
  machine.padDown(SNARE)
  machine.toggleRecord()
  t.is(getStep(machine.currentPattern, KICK, 0), 2)
  machine.undo()
  t.is(getStep(machine.currentPattern, KICK, 0), 0)
  t.is(getStep(machine.currentPattern, SNARE, 2), 0)
  machine.redo()
  t.is(getStep(machine.currentPattern, SNARE, 2), 2)
})

test('hits recorded after an undo get their own undo step', (t) => {
  const { machine, time } = setup(withPattern({}))
  machine.toggleRecord()
  time.advance(0.03)
  machine.padDown(KICK)
  machine.undo()
  t.is(getStep(machine.currentPattern, KICK, 0), 0)
  // Still recording: this snare starts a new take.
  time.advance(0.25)
  machine.padDown(SNARE)
  t.is(getStep(machine.currentPattern, SNARE, 2), 2)
  t.false(machine.getState().canRedo)
  machine.undo()
  t.is(getStep(machine.currentPattern, SNARE, 2), 0)
  machine.redo()
  t.is(getStep(machine.currentPattern, SNARE, 2), 2)
})

test('stopping ends a recording take', (t) => {
  const { machine, time } = setup(withPattern({}))
  machine.toggleRecord()
  time.advance(0.03)
  machine.padDown(KICK)
  machine.stop()
  machine.play()
  time.advance(0.28)
  machine.padDown(SNARE)
  machine.undo()
  t.is(getStep(machine.currentPattern, SNARE, 2), 0)
  t.is(getStep(machine.currentPattern, KICK, 0), 2)
})

test('step edits can be undone and redone', (t) => {
  const { machine } = setup(withPattern({}))
  machine.toggleStep(KICK, 3)
  machine.cycleStep(KICK, 3)
  t.is(getStep(machine.currentPattern, KICK, 3), 3)
  t.true(machine.getState().canUndo)
  machine.undo()
  t.is(getStep(machine.currentPattern, KICK, 3), 2)
  machine.undo()
  t.is(getStep(machine.currentPattern, KICK, 3), 0)
  t.false(machine.getState().canUndo)
  machine.redo()
  t.is(getStep(machine.currentPattern, KICK, 3), 2)
})

test('switching pattern while playing waits for the end of the loop', (t) => {
  const { output, machine, time } = setup((bank) => ({
    ...bank,
    current: 0,
    patterns: bank.patterns
      .with(0, patternFromText(PADS.length, { [KICK]: 'x.......' }, 8))
      .with(1, patternFromText(PADS.length, { [SNARE]: 'x.......' }, 8)),
  }))
  machine.play()
  time.advance(0.3)
  machine.selectPattern(1)
  t.is(machine.getState().queued, 1)
  t.is(machine.getState().playingPattern, 0)
  t.false(output.ids().includes('snare'))
  time.advance(1)
  t.true(output.ids().includes('snare'))
  t.is(machine.getState().queued, undefined)
  t.is(machine.getState().playingPattern, 1)
})

test('switching pattern while playing is saved', (t) => {
  const { machine, time, saved } = setup()
  machine.play()
  time.advance(0.2)
  machine.selectPattern(2)
  t.is(saved.at(-1)?.current, 2)
})

test('note repeat rolls a held pad on every step', (t) => {
  const { output, machine, time } = setup(withPattern({}))
  machine.toggleNoteRepeat()
  machine.play()
  time.advance(0.05)
  machine.padDown(SNARE)
  time.advance(0.5)
  machine.padUp(SNARE)
  const rolled = output.ids().filter((id) => id === 'snare').length
  t.true(rolled >= 4)
  time.advance(0.5)
  t.is(output.ids().filter((id) => id === 'snare').length, rolled)
})

test('tempo, swing and tap tempo stay in range', (t) => {
  const { machine, time } = setup()
  machine.nudgeTempo(500)
  t.is(machine.bank.tempo, 300)
  machine.setTempo(90)
  for (let tap = 0; tap < 4; tap++) {
    machine.tapTempo()
    time.advance(0.5)
  }

  t.is(machine.bank.tempo, 120)
  machine.cycleSwing()
  t.is(machine.bank.swing, 54)
  machine.setSwing(70)
  machine.cycleSwing()
  t.is(machine.bank.swing, 50)
})

test('tap tempo starts over after a pause and keeps to the tempo range', (t) => {
  const { machine, time } = setup()
  machine.tapTempo()
  t.is(machine.getState().message, 'Tap again to set the tempo')
  time.advance(0.6)
  machine.tapTempo()
  t.is(machine.bank.tempo, 100)
  // A long pause starts the count again rather than dragging the tempo down.
  time.advance(4)
  machine.tapTempo()
  t.is(machine.bank.tempo, 100)
  time.advance(0.25)
  machine.tapTempo()
  t.is(machine.bank.tempo, 240)
  // Taps faster than 300 BPM give the top of the range.
  for (let tap = 0; tap < 6; tap++) {
    time.advance(0.1)
    machine.tapTempo()
  }

  t.is(machine.bank.tempo, 300)
  // And slower than 30 BPM the bottom, while still close enough to count.
  time.advance(5)
  machine.tapTempo()
  time.advance(2.2)
  machine.tapTempo()
  t.is(machine.bank.tempo, 30)
})

test('pattern length steps through the choices', (t) => {
  const { machine } = setup((bank) => ({
    ...bank,
    patterns: bank.patterns.with(0, createPattern(PADS.length, 16)),
    current: 0,
  }))
  machine.cycleLength(1)
  t.is(machine.currentPattern.length, 24)
  machine.cycleLength(-1)
  machine.cycleLength(-1)
  t.is(machine.currentPattern.length, 12)
})

test('doubling a pattern copies it after itself, and stops at 64 steps', (t) => {
  const { machine } = setup(withPattern({ [KICK]: 'x..x..x.' }))
  const first = machine.currentPattern.tracks[KICK]!.slice(0, 8)
  machine.doubleLength()
  t.is(machine.currentPattern.length, 16)
  t.deepEqual(machine.currentPattern.tracks[KICK]!.slice(8, 16), first)
  t.is(
    machine.getState().message,
    'Pattern 1: 16 steps, the second half a copy'
  )
  machine.doubleLength()
  machine.doubleLength()
  machine.doubleLength()
  t.is(machine.currentPattern.length, 64)
  t.regex(machine.getState().message ?? '', /over 64/v)
  machine.undo()
  t.is(machine.currentPattern.length, 32)
})

test('holding track right copies into the next empty pattern and goes there', (t) => {
  const { machine } = setup(withPattern({ [KICK]: 'x..x..x.' }))
  for (let slot = 1; slot < 8; slot++) {
    machine.selectPattern(slot)
    machine.clearPattern()
  }

  machine.selectPattern(0)
  const first = machine.bank.patterns[0]!
  machine.copyToNext()
  t.is(machine.bank.current, 1)
  t.deepEqual(machine.bank.patterns[1], first)
  t.regex(machine.getState().message ?? '', /Copied pattern 1 to 2/v)
  machine.copyToNext()
  t.is(machine.bank.current, 2)
  for (let press = 0; press < 6; press++) {
    machine.copyToNext()
  }

  t.is(machine.bank.current, 7)
  t.regex(machine.getState().message ?? '', /All 8 patterns have/v)
})

test('copying a pattern fills another slot', (t) => {
  const { machine } = setup(withPattern({ [KICK]: 'x' }))
  machine.copyPatternTo(5)
  t.is(getStep(machine.bank.patterns[5]!, KICK, 0), 2)
})

test('changing kits reloads the sounds', async (t) => {
  const { output, machine } = setup()
  const before = output.sounds.get('kick')
  machine.cycleKit(1)
  t.is(machine.getState().kitName, 'Studio')
  t.is(machine.bank.kit, 'Studio')
  t.is(machine.getState().message, 'Loading the Studio kit…')
  // Kits that aren't ready yet load in the background.
  await nextTurn()
  t.not(output.sounds.get('kick'), before)
  t.is(machine.getState().message, undefined)
})

test('pad settings are kept in range and reshape the sound', (t) => {
  const { output, machine, time } = setup()
  const before = output.sounds.get('snare')!
  machine.setPad(SNARE, { tune: 40, level: 9 })
  t.is(machine.bank.pads.snare.tune, 12)
  t.is(machine.bank.pads.snare.level, 1.5)
  time.advance(0.1)
  t.true(output.sounds.get('snare')!.length < before.length)
})

test('a pad change that changes nothing adds no undo step', (t) => {
  const { machine, saved } = setup()
  machine.setPad(SNARE, { level: 9 })
  machine.toggleStep(KICK, 1)
  const reported = saved.length
  // Holding the key at the top of the range repeats it many times.
  for (let index = 0; index < 150; index++) {
    machine.setPad(SNARE, { level: 9 })
  }

  t.is(saved.length, reported)
  machine.undo()
  t.is(getStep(machine.currentPattern, KICK, 1), 0)
  t.true(machine.getState().canUndo)
  machine.undo()
  t.is(machine.bank.pads.snare.level, createBank().pads.snare.level)
  t.false(machine.getState().canUndo)
})

test('a long sound is tuned a slice at a time and plays as it was until then', (t) => {
  const { output, machine, time } = setup()
  const crash = PADS.findIndex((pad) => pad.id === 'crash')
  const before = output.sounds.get('crash')!
  t.true(before.length > 44_100, 'a long sound')
  machine.setPad(crash, { tune: -12 })
  // Nothing was tuned in one go: the pad still has its old sound.
  t.is(output.sounds.get('crash'), before)
  time.advance(1)
  const after = output.sounds.get('crash')!
  t.true(Math.abs(after.length - before.length * 2) <= 2, String(after.length))
  // Tuning back to where it was is instant.
  machine.setPad(crash, { tune: 0 })
  t.is(output.sounds.get('crash')!.length, before.length)
})

test('bank changes are reported for saving', (t) => {
  const { machine, saved } = setup()
  machine.setTempo(111)
  t.is(saved.at(-1)?.tempo, 111)
})

test('notices fade after a few seconds, and problems stay until Esc', (t) => {
  const { machine, time } = setup()
  machine.showMessage('hello')
  t.is(machine.getState().message, 'hello')
  t.is(machine.getState().shownMessage?.kind, 'notice')
  time.advance(3.9)
  t.is(machine.getState().message, 'hello')
  time.advance(0.2)
  t.is(machine.getState().message, undefined)
  machine.showProblem('No sound player', 'sound')
  machine.showMessage('Count-in off')
  time.advance(10)
  // A problem stays, over any notice, until it's dismissed.
  t.is(machine.getState().message, 'No sound player')
  t.is(machine.getState().shownMessage?.kind, 'problem')
  machine.messages.dismiss()
  t.is(machine.getState().message, undefined)
  // The help still lists it, until it comes right.
  t.deepEqual(machine.messages.recall(), ['! No sound player'])
  machine.resolveProblem('sound')
  t.deepEqual(machine.messages.recall(), [])
})

test('a failed save says "not saved" until a save works', (t) => {
  const { machine } = setup()
  machine.setSaveProblem("Couldn't save patterns to bank.json: EACCES")
  t.true(machine.getState().notSaved)
  t.regex(machine.getState().message ?? '', /^Couldn't save/v)
  machine.setSaveProblem(undefined)
  t.false(machine.getState().notSaved)
  t.is(machine.getState().message, undefined)
})

test('panic silences everything', (t) => {
  const { output, machine } = setup()
  machine.panic()
  t.is(output.stopped, 1)
})

test('recording from stopped counts in a bar, then records from the downbeat', (t) => {
  const { output, machine, time } = setup(
    withPattern({ [KICK]: 'x.......' }),
    0,
    1
  )
  machine.toggleRecord()
  t.true(machine.getState().playing)
  t.is(machine.getState().countingIn, 4)
  t.is(machine.getState().takeBar, undefined)
  // Beats at 0.03, 0.53, 1.03 and 1.53 s; the pattern starts at 2.03 s.
  time.advance(0.6)
  t.is(machine.getState().countingIn, 3)
  // A hit during the count-in isn't recorded.
  machine.padDown(SNARE)
  t.is(getStep(machine.currentPattern, SNARE, 0), 0)
  t.is(getStep(machine.currentPattern, SNARE, 4), 0)
  time.advance(1)
  t.is(machine.getState().countingIn, 1)
  t.deepEqual(
    output.ids().filter((id) => id !== 'snare'),
    ['click-high', 'click-low', 'click-low', 'click-low']
  )
  // Slightly early for the downbeat still lands on it.
  time.advance(0.4)
  machine.padDown(SNARE)
  t.is(getStep(machine.currentPattern, SNARE, 0), 2)
  time.advance(0.1)
  t.is(machine.getState().countingIn, undefined)
  t.is(machine.getState().step, 0)
  t.is(machine.getState().takeBar, 1)
  t.true(output.ids().includes('kick'))
  // Eight steps of pattern later, the take is in its second bar.
  time.advance(2)
  t.is(machine.getState().takeBar, 2)
})

test('the count-in can be two bars, turned off, or called off', (t) => {
  const two = setup(withPattern({}), 0, 2)
  two.machine.toggleRecord()
  t.is(two.machine.getState().countingIn, 8)
  // REC again during the count-in stops before anything plays.
  two.machine.toggleRecord()
  t.false(two.machine.getState().playing)
  t.false(two.machine.getState().recording)
  t.is(two.machine.getState().countingIn, undefined)

  const { machine } = setup(withPattern({}), 0, 1)
  machine.toggleCountIn()
  t.is(machine.getState().countIn, 0)
  machine.toggleRecord()
  t.is(machine.getState().countingIn, undefined)
  machine.stop()
  machine.toggleCountIn()
  t.is(machine.getState().countIn, 1)
  // REC stays armed after stop, so play counts in again.
  t.true(machine.getState().recording)
  machine.play()
  t.is(machine.getState().countingIn, 4)
})

test('playing without REC armed never counts in', (t) => {
  const { machine } = setup(withPattern({}), 0, 1)
  machine.play()
  t.is(machine.getState().countingIn, undefined)
})

test('Shift+U takes back recorded hits one at a time, newest first', (t) => {
  const { machine, time } = setup(withPattern({}))
  machine.toggleRecord()
  time.advance(0.03)
  machine.padDown(KICK)
  time.advance(0.25)
  machine.padDown(SNARE)
  t.deepEqual(machine.undoHit(), { result: 'undone', track: SNARE })
  t.is(getStep(machine.currentPattern, SNARE, 2), 0)
  t.is(getStep(machine.currentPattern, KICK, 0), 2)
  t.deepEqual(machine.undoHit(), { result: 'undone', track: KICK })
  t.is(getStep(machine.currentPattern, KICK, 0), 0)
  t.deepEqual(machine.undoHit(), { result: 'nothing' })
  // U brings the last hit taken back.
  machine.undo()
  t.is(getStep(machine.currentPattern, KICK, 0), 2)
})

test('taking back a hit restores what the step held before', (t) => {
  const { machine, time } = setup(withPattern({ [KICK]: 'o.......' }))
  machine.toggleRecord()
  time.advance(0.03)
  machine.padDown(KICK, 3)
  t.is(getStep(machine.currentPattern, KICK, 0), 3)
  machine.undoHit()
  t.is(getStep(machine.currentPattern, KICK, 0), 1)
})

test('hits already removed another way are skipped', (t) => {
  const { machine, time } = setup(withPattern({}))
  machine.toggleRecord()
  time.advance(0.03)
  machine.padDown(KICK)
  time.advance(0.25)
  machine.padDown(SNARE)
  machine.toggleStep(SNARE, 2)
  t.deepEqual(machine.undoHit(), { result: 'undone', track: KICK })
  t.deepEqual(machine.undoHit(), { result: 'nothing' })
})

test('the hit budget keeps only the newest hits', (t) => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock, 0)
  const machine = new DrumMachine({
    output,
    bank: withPattern({})({ ...createBank(), tempo: 120 }),
    timers: time.timers,
    lookahead: 0.1,
    countIn: 0,
    undoHits: 1,
  })
  t.is(machine.undoHits, 1)
  machine.toggleRecord()
  time.advance(0.03)
  machine.padDown(KICK)
  time.advance(0.25)
  machine.padDown(SNARE)
  t.deepEqual(machine.undoHit(), { result: 'undone', track: SNARE })
  t.deepEqual(machine.undoHit(), { result: 'nothing' })
  t.is(getStep(machine.currentPattern, KICK, 0), 2)
})

test('an undo budget of 0 turns hit-by-hit undo off', (t) => {
  const time = new FakeTime()
  const machine = new DrumMachine({
    output: new RecordingOutput(time.clock, 0),
    bank: createBank(),
    timers: time.timers,
    undoHits: 0,
  })
  t.deepEqual(machine.undoHit(), { result: 'off' })
})

test('bringBackHit puts taken-back hits back, the last taken first', (t) => {
  const { machine, time } = setup(withPattern({ [KICK]: 'o.......' }))
  machine.toggleRecord()
  time.advance(0.03)
  machine.padDown(KICK, 3)
  time.advance(0.25)
  machine.padDown(SNARE)
  machine.undoHit()
  machine.undoHit()
  t.is(getStep(machine.currentPattern, KICK, 0), 1)
  t.is(getStep(machine.currentPattern, SNARE, 2), 0)
  t.deepEqual(machine.bringBackHit(), { result: 'brought', track: KICK })
  t.is(getStep(machine.currentPattern, KICK, 0), 3)
  t.is(getStep(machine.currentPattern, SNARE, 2), 0)
  t.deepEqual(machine.bringBackHit(), { result: 'brought', track: SNARE })
  t.is(getStep(machine.currentPattern, SNARE, 2), 2)
  t.deepEqual(machine.bringBackHit(), { result: 'nothing' })
  // U undoes a bring-back like any other change.
  machine.undo()
  t.is(getStep(machine.currentPattern, SNARE, 2), 0)
})

test('a recorded hit after taking back leaves nothing to bring back', (t) => {
  const { machine, time } = setup(withPattern({}))
  machine.toggleRecord()
  time.advance(0.03)
  machine.padDown(KICK)
  machine.undoHit()
  time.advance(0.25)
  machine.padDown(SNARE)
  t.deepEqual(machine.bringBackHit(), { result: 'nothing' })
  t.is(getStep(machine.currentPattern, KICK, 0), 0)
})

test('a step changed since its hit was taken back keeps the change', (t) => {
  const { machine, time } = setup(withPattern({}))
  machine.toggleRecord()
  time.advance(0.03)
  machine.padDown(KICK)
  time.advance(0.25)
  machine.padDown(SNARE)
  machine.undoHit()
  machine.undoHit()
  machine.toggleStep(SNARE, 2)
  const snare = getStep(machine.currentPattern, SNARE, 2)
  t.deepEqual(machine.bringBackHit(), { result: 'brought', track: KICK })
  t.deepEqual(machine.bringBackHit(), { result: 'nothing' })
  t.is(getStep(machine.currentPattern, SNARE, 2), snare)
})

test('with an undo budget of 0 there is nothing to bring back', (t) => {
  const time = new FakeTime()
  const machine = new DrumMachine({
    output: new RecordingOutput(time.clock, 0),
    bank: createBank(),
    timers: time.timers,
    undoHits: 0,
  })
  t.deepEqual(machine.bringBackHit(), { result: 'off' })
})

test('L stops at the longest and Shift+L at the shortest, saying the length', (t) => {
  const { machine } = setup()
  const lengths: number[] = []
  for (let press = 0; press < 8; press++) {
    machine.cycleLength(1)
    lengths.push(machine.currentPattern.length)
  }

  t.deepEqual(lengths, [24, 32, 48, 64, 64, 64, 64, 64])
  t.is(
    machine.getState().message,
    'Pattern 1 is 64 steps, the longest (Shift+L shortens)'
  )
  machine.cycleLength(-1)
  t.is(machine.getState().message, 'Pattern 1: 48 steps')
  for (let press = 0; press < 8; press++) {
    machine.cycleLength(-1)
  }

  t.is(machine.currentPattern.length, 8)
  t.is(
    machine.getState().message,
    'Pattern 1 is 8 steps, the shortest (L lengthens)'
  )
})

test('toggles say what they did', (t) => {
  const { machine } = setup()
  machine.toggleMetronome()
  t.is(machine.getState().message, 'Click on')
  machine.toggleMetronome()
  t.is(machine.getState().message, 'Click off')
  machine.toggleNoteRepeat()
  t.regex(machine.getState().message ?? '', /^Note repeat on/v)
  machine.toggleMute(KICK)
  t.is(machine.getState().message, 'Kick muted')
  machine.toggleMute(KICK)
  t.is(machine.getState().message, 'Kick plays again')
  machine.cycleSwing()
  t.is(machine.getState().message, 'Swing 54%')
  machine.toggleStep(KICK, 1)
  t.regex(
    machine.getState().message ?? '',
    /^Kick, step 2: (?:off {2}\(\. adds a hit\)|on {2}\(, accents it, \. takes it out\))$/v
  )
})

test('undo and redo say what they took back', (t) => {
  const { machine } = setup()
  machine.setPad(KICK, { level: 0.5 })
  machine.undo()
  t.is(machine.getState().message, 'Undid the Kick level · Y redoes it')
  machine.redo()
  t.is(machine.getState().message, 'Redid the Kick level')
  machine.addToSong()
  machine.undo()
  t.is(
    machine.getState().message,
    'Undid adding pattern 1 to the song · Y redoes it'
  )
})

test('a problem given a short form keeps it for narrow windows', (t) => {
  const { machine } = setup()
  machine.showProblem(
    "Couldn't read the patterns; the old file is kept aside as bank.broken-1.json, and tDrums started fresh. /a/bank.json: bad",
    'patterns',
    "Couldn't read the patterns"
  )
  t.is(machine.getState().shownMessage?.short, "Couldn't read the patterns")
})

test('Capture writes the hits of the last time round, as one take', (t) => {
  const { machine, time } = setup(withPattern({}))
  machine.capture()
  t.regex(machine.getState().message ?? '', /^Play the pattern/v)
  machine.play()
  machine.pressButton('capture')
  t.regex(machine.getState().message ?? '', /^Nothing to capture/v)
  // Too long ago: two seconds go by to a time round.
  time.advance(0.27)
  machine.padDown(HAT)
  time.advance(2)
  machine.padDown(SNARE)
  time.advance(0.2)
  machine.padDown(KICK, 3)
  t.is(getStep(machine.currentPattern, SNARE, 2), 0)
  machine.pressButton('capture')
  t.is(machine.getState().message, 'Captured 2 hits into the pattern')
  t.is(getStep(machine.currentPattern, SNARE, 2), 2)
  t.is(getStep(machine.currentPattern, KICK, 4), 3)
  t.is(getStep(machine.currentPattern, HAT, 2), 0)
  machine.undo()
  t.is(getStep(machine.currentPattern, SNARE, 2), 0)
  t.is(getStep(machine.currentPattern, KICK, 4), 0)
  machine.dispose()
})
