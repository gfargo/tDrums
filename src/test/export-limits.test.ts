import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { encodeWav } from '@gfargo/tsoundkit/wav'
import { createBank, saveBank } from '../bank.js'
import { findKit, KITS } from '../drums/kits.js'
import { PADS } from '../drums/pads.js'
import { kitSounds, TunedSounds } from '../drums/sounds.js'
import {
  chainSeconds,
  chainToWav,
  chainToWavInSlices,
  emptyChainProblem,
  MAX_LOOPS,
  MAX_WAV_SECONDS,
  renderChain,
  renderChainInSlices,
  repeatPattern,
  savedText,
  songChain,
  wavLengthProblem,
} from '../export.js'
import { DrumMachine } from '../machine.js'
import {
  createPattern,
  setRatchet,
  setStep,
  type Pattern,
} from '../sequencer/pattern.js'
import { Controls } from '../ui/controls.js'
import { FakeTime, RecordingOutput } from './helpers.js'

const bin = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'bin.js'
)

/**
Run `tdrums` on a bank of its own, in a folder of its own.
*/
const runExport = (file: string, flags: string[], tempo = 100) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-export-'))
  const bank = path.join(folder, 'bank.json')
  saveBank(bank, { ...createBank(), tempo })
  const result = spawnSync(
    process.execPath,
    [bin, 'export', path.join(folder, file), ...flags, '--bank', bank],
    {
      encoding: 'utf8',
      // eslint-disable-next-line @typescript-eslint/naming-convention
      env: { ...process.env, XDG_CONFIG_HOME: folder },
    }
  )
  return {
    result,
    files: fs.readdirSync(folder).filter((name) => name.startsWith('out')),
    done() {
      fs.rmSync(folder, { recursive: true, force: true })
    },
  }
}

test('tdrums export refuses a latency over 2 seconds, as the other apps do', (t) => {
  const { result, files, done } = runExport('out.wav', ['--latency', '60'])
  t.is(result.status, 1)
  t.is(
    result.stderr.trim(),
    '--latency must be a number of seconds from 0 to 2'
  )
  t.deepEqual(files, [])
  done()
})

test('--loops is a whole number from 1 to 256', (t) => {
  t.is(MAX_LOOPS, 256)
  for (const loops of ['0', '257', '2000', '1.5']) {
    const { result, files, done } = runExport('out.mid', ['--loops', loops])
    t.is(result.status, 1)
    t.is(result.stderr.trim(), '--loops must be a whole number from 1 to 256')
    t.deepEqual(files, [])
    done()
  }

  const { result, files, done } = runExport('out.mid', ['--loops', '256'])
  t.is(result.status, 0, result.stderr)
  t.deepEqual(files, ['out.mid'])
  done()
})

test('a WAV export longer than 20 minutes is refused; a MIDI one is fine', (t) => {
  // 16 steps at 30 BPM last 8 s, so 256 loops are over half an hour.
  const wav = runExport('out.wav', ['--loops', '256'], 30)
  t.is(wav.result.status, 1)
  t.regex(
    wav.result.stderr,
    /^Too long for a WAV file: 35 minutes, and the most is 20\. Use fewer --loops, or write a \.mid file\./v
  )
  t.deepEqual(wav.files, [])
  wav.done()
  const midi = runExport('out.mid', ['--loops', '256'], 30)
  t.is(midi.result.status, 0, midi.result.stderr)
  midi.done()
})

test('how long a chain lasts decides whether it fits in a WAV file', (t) => {
  const bank = { ...createBank(), tempo: 120 }
  // A bar of 16 sixteenths at 120 BPM is 2 s.
  t.is(chainSeconds(bank, repeatPattern(0, 3)), 6)
  t.is(wavLengthProblem(bank, repeatPattern(0, MAX_LOOPS)), undefined)
  const slow = { ...bank, tempo: 30, song: [0, 1, 2, 3] }
  t.true(chainSeconds(slow, songChain(slow, MAX_LOOPS)) > MAX_WAV_SECONDS)
  t.regex(
    wavLengthProblem(slow, songChain(slow, MAX_LOOPS)) ?? '',
    /the most is 20$/v
  )
})

test('a loop-ready export ends on the loop and starts as the loop comes round', (t) => {
  const bank = createBank()
  const sounds = kitSounds(KITS[0]!)
  for (const slot of [0, 4]) {
    const loop = renderChain(bank, sounds, repeatPattern(slot), true)
    // Exactly the pattern's length: at 100 BPM, 0.15 seconds a step.
    t.is(
      loop.length / 2,
      Math.round(bank.patterns[slot]!.length * 0.15 * 44_100)
    )
    t.true(renderChain(bank, sounds, repeatPattern(slot)).length > loop.length)
    // The same audio as the second time through a pattern played on, with
    // the first time's ringing hits over its start.
    const played = renderChain(bank, sounds, repeatPattern(slot, 3))
    t.deepEqual(played.subarray(loop.length, loop.length * 2), loop)
  }

  // A sound that rings over several loops: the Boom kick lasts over 4 s,
  // and 8 steps at 120 BPM loop every second.
  const kick = PADS.findIndex((pad) => pad.id === 'kick')
  const short = {
    ...bank,
    tempo: 120,
    current: 0,
    patterns: bank.patterns.with(
      0,
      setStep(createPattern(PADS.length, 8), kick, 0, 3)
    ),
  }
  const boom = kitSounds(findKit('Boom')!)
  const loop = renderChain(short, boom, repeatPattern(0), true)
  t.is(loop.length / 2, 44_100)
  t.true(renderChain(short, boom, repeatPattern(0)).length > loop.length * 4)
  // Once every kick that still rings has started, each pass sounds alike.
  const played = renderChain(short, boom, repeatPattern(0, 7))
  t.deepEqual(played.subarray(loop.length * 6, loop.length * 7), loop)
})

test('--loop-ready writes a shorter WAV that ends on the loop', (t) => {
  const plain = runExport('out.wav', [])
  const ready = runExport('out.wav', ['--loop-ready'])
  // The command says where it wrote: "Wrote pattern 1 to /…/out.wav".
  const size = (run: typeof plain) =>
    fs.statSync(run.result.stdout.trim().split(' to ').at(-1)!).size
  t.is(ready.result.status, 0)
  t.true(size(ready) < size(plain))
  // 16 steps at 100 BPM, 16-bit stereo, after a 44-byte header.
  t.is(size(ready), 44 + Math.round(16 * 0.15 * 44_100) * 4)
  plain.done()
  ready.done()
})

test('a busy export keeps a ringing crash to its end', (t) => {
  const track = (id: string) => PADS.findIndex((pad) => pad.id === id)
  const withSteps = (pattern: Pattern, id: string): Pattern => {
    let next = pattern
    for (let step = 0; step < 16; step++) {
      next = setRatchet(setStep(next, track(id), step, 1), track(id), step, 4)
    }

    return next
  }

  const crash = setStep(createPattern(PADS.length, 16), track('crash'), 0, 3)
  // Rim and hat ratchets on every step: about 75 hits a second at 140 BPM.
  const busy = withSteps(withSteps(crash, 'rim'), 'closedHat')
  const bank = { ...createBank(), tempo: 140, current: 0 }
  const sounds = kitSounds(KITS[0]!)
  const render = (pattern: Pattern) =>
    renderChain(
      { ...bank, patterns: bank.patterns.with(0, pattern) },
      sounds,
      repeatPattern(0)
    )
  // From 2.5 to 3.5 s, after the loop's own short hits have died away,
  // only the crash rings.
  const level = (audio: Float32Array) => {
    let sum = 0
    for (let index = 2.5 * 44_100 * 2; index < 3.5 * 44_100 * 2; index++) {
      sum += audio[index]! ** 2
    }

    return Math.sqrt(sum / (44_100 * 2))
  }

  const alone = level(render(crash))
  const withBusy = level(render(busy))
  t.true(alone > 0.001)
  t.true(Math.abs(withBusy - alone) < alone * 0.05)
})

test('an export rendered in slices pauses between them and matches one rendered at once', async (t) => {
  const bank = createBank()
  const sounds = kitSounds(KITS[0]!)
  const chain = repeatPattern(4, 3)
  let pauses = 0
  const sliced = await renderChainInSlices(bank, sounds, chain, {
    async pause() {
      pauses++
    },
  })
  const whole = renderChain(bank, sounds, chain)
  // About a pause for each second of audio.
  t.true(pauses >= Math.floor(whole.length / 2 / 44_100))
  t.deepEqual(sliced, whole)
})

test('an export written in slices pauses while it encodes and matches one written at once', async (t) => {
  const bank = createBank()
  const sounds = kitSounds(KITS[0]!)
  const chain = repeatPattern(4, 3)
  for (const loopReady of [false, true]) {
    let renderPauses = 0
    // eslint-disable-next-line no-await-in-loop -- one export at a time
    await renderChainInSlices(bank, sounds, chain, {
      loopReady,
      async pause() {
        renderPauses++
      },
    })
    let pauses = 0
    // eslint-disable-next-line no-await-in-loop -- one export at a time
    const sliced = await chainToWavInSlices(bank, sounds, chain, {
      loopReady,
      async pause() {
        pauses++
      },
    })
    const audio = renderChain(bank, sounds, chain, loopReady)
    t.deepEqual(sliced, encodeWav(audio, 44_100, 2))
    t.deepEqual(sliced, chainToWav(bank, sounds, chain, loopReady))
    // About a pause for each second encoded, too.
    t.true(pauses >= renderPauses + Math.floor(audio.length / 2 / 44_100))
  }
})

test('an export shapes tuned pads from the tuned sounds it is given', async (t) => {
  class CountingTunedSounds extends TunedSounds {
    asked = 0
    override get(sound: Float32Array, tune: number): Float32Array {
      this.asked++
      return super.get(sound, tune)
    }
  }

  const base = createBank()
  const pads = { ...base.pads, crash: { ...base.pads.crash, tune: -3 } }
  const bank = { ...base, pads }
  const sounds = kitSounds(KITS[0]!)
  const tuned = new CountingTunedSounds()
  const sliced = await renderChainInSlices(bank, sounds, repeatPattern(0), {
    tuned,
    async pause() {
      // Nothing else to do.
    },
  })
  t.is(tuned.asked, PADS.length)
  t.deepEqual(sliced, renderChain(bank, sounds, repeatPattern(0)))
})

test('the export key says it is exporting until the files are written', async (t) => {
  const time = new FakeTime()
  const machine = new DrumMachine({
    output: new RecordingOutput(time.clock),
    bank: createBank(),
    timers: time.timers,
  })
  let written = Promise.withResolvers<string>()
  let calls = 0
  const controls = new Controls({
    machine,
    async onExport() {
      calls++
      return written.promise
    },
  })
  const press = (): void => {
    for (const type of ['press', 'release'] as const) {
      controls.handle({
        char: '9',
        name: undefined,
        shift: false,
        ctrl: false,
        meta: false,
        type,
      })
    }
  }

  press()
  t.is(machine.getState().message, 'Exporting…')
  press()
  t.is(calls, 1)
  t.is(machine.getState().message, 'Still exporting…')
  written.resolve('Saved it')
  await new Promise((resolve) => {
    setImmediate(resolve)
  })
  t.is(machine.getState().message, 'Saved it')
  written = Promise.withResolvers<string>()
  press()
  t.is(calls, 2)
})

test('an empty pattern or song is not exported as silence', (t) => {
  const bank = createBank()
  t.is(emptyChainProblem(bank, repeatPattern(0)), undefined)
  t.is(
    emptyChainProblem(bank, repeatPattern(7)),
    "Pattern 8 is empty: there's nothing to export"
  )
  const blank = { ...bank, patterns: bank.patterns.with(6, bank.patterns[7]!) }
  t.regex(
    emptyChainProblem(blank, [7, 7, 6]) ?? '',
    /song's patterns are all empty/v
  )
  t.is(emptyChainProblem(bank, [7, 0]), undefined)
})

test('the export message keeps the folder, however narrow the window', (t) => {
  const wav =
    '/home/sam/Music/drum exports/tdrums-pattern-1-20261218-120000.wav'
  t.is(
    savedText(wav, 120, '/home/sam'),
    'Saved ~/Music/drum exports/tdrums-pattern-1-20261218-120000.wav and .mid'
  )
  const narrow = savedText(wav, 60, '/home/sam')
  t.true(narrow.startsWith('Saved ~/M'), narrow)
  t.true(narrow.endsWith('.wav and .mid'), narrow)
  t.true(narrow.length <= 58, narrow)
})
