import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { createBank, saveBank } from '../bank.js'
import { KITS } from '../drums/kits.js'
import { kitSounds } from '../drums/sounds.js'
import {
  chainSeconds,
  MAX_LOOPS,
  MAX_WAV_SECONDS,
  renderChain,
  renderChainInSlices,
  repeatPattern,
  songChain,
  wavLengthProblem,
} from '../export.js'
import { DrumMachine } from '../machine.js'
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

test('--loops is a whole number from 1 to 256', (t) => {
  t.is(MAX_LOOPS, 256)
  for (const loops of ['0', '257', '2000', '1.5']) {
    const { result, files, done } = runExport('out.mid', ['--loops', loops])
    t.is(result.status, 1)
    t.is(result.stderr.trim(), '--loops needs a whole number from 1 to 256')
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

test('an export rendered in slices pauses between them and matches one rendered at once', async (t) => {
  const bank = createBank()
  const sounds = kitSounds(KITS[0]!)
  const chain = repeatPattern(4, 3)
  let pauses = 0
  const sliced = await renderChainInSlices(bank, sounds, chain, async () => {
    pauses++
  })
  const whole = renderChain(bank, sounds, chain)
  // About a pause for each second of audio.
  t.true(pauses >= Math.floor(whole.length / 2 / 44_100))
  t.deepEqual(sliced, whole)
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
        char: 'o',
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
