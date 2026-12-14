import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import { encodeWav } from '@gfargo/tsoundkit/wav'
import { createBank } from '../bank.js'
import { KITS } from '../drums/kits.js'
import { loadSampleDirectory } from '../drums/sounds.js'
import { DrumMachine } from '../machine.js'
import { loadStartSamples, sampleFolder } from '../settings.js'
import App from '../ui/app.js'
import { FakeTime, RecordingOutput } from './helpers.js'

const bin = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'bin.js'
)

const delay = async (ms: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

/**
A config folder with tDrums's settings file in it, and two sample folders
beside it whose kicks sound different.
*/
const setUp = (t: { teardown: (callback: () => void) => void }) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-samples-setting-'))
  t.teardown(() => {
    fs.rmSync(home, { recursive: true, force: true })
  })
  const config = path.join(home, 'tdrums')
  fs.mkdirSync(config)
  const kickIn = (folder: string, level: number) => {
    fs.mkdirSync(folder, { recursive: true })
    fs.writeFileSync(
      path.join(folder, 'kick.wav'),
      encodeWav(new Float32Array(2205).fill(level), 22_050, 1)
    )
    return folder
  }

  const exported = (
    name: string,
    settings?: Record<string, unknown>,
    flags: string[] = []
  ) => {
    if (settings !== undefined) {
      fs.writeFileSync(
        path.join(config, 'settings.json'),
        JSON.stringify(settings)
      )
    }

    const file = path.join(home, name)
    const result = spawnSync(
      process.execPath,
      [bin, 'export', file, '--bank', path.join(home, 'bank.json'), ...flags],
      {
        encoding: 'utf8',
        cwd: home,
        // eslint-disable-next-line @typescript-eslint/naming-convention
        env: { ...process.env, XDG_CONFIG_HOME: home },
      }
    )
    return { ...result, wav: fs.readFileSync(file) }
  }

  return {
    soft: kickIn(path.join(config, 'soft'), 0.2),
    loud: kickIn(path.join(home, 'loud'), 0.6),
    exported,
  }
}

test('the samples setting loads its folder each time, and --samples wins over it', (t) => {
  const { soft, exported } = setUp(t)
  const kit = exported('kit.wav')
  t.is(kit.status, 0, kit.stderr)
  // A relative folder in the setting starts from the settings file's folder.
  const fromSetting = exported('setting.wav', { samples: 'soft' })
  t.is(fromSetting.status, 0, fromSetting.stderr)
  t.notDeepEqual(fromSetting.wav, kit.wav)
  const fromFlag = exported('flag.wav', {}, ['--samples', soft])
  t.deepEqual(fromSetting.wav, fromFlag.wav)
  // The flag wins, and a relative flag starts from where tDrums started.
  const loudFlag = exported('loud.wav', {}, ['--samples', 'loud'])
  t.notDeepEqual(loudFlag.wav, fromSetting.wav)
  const both = exported('both.wav', { samples: soft }, ['--samples', 'loud'])
  t.deepEqual(both.wav, loudFlag.wav)
})

test('a samples setting that names a bad folder does not stop tDrums', (t) => {
  const { exported } = setUp(t)
  const kit = exported('kit.wav')
  const gone = exported('gone.wav', { samples: '~/no/such/folder/here' })
  t.is(gone.status, 0, gone.stderr)
  // Nothing to load, so the kit plays, as with a --samples folder like it.
  t.deepEqual(gone.wav, kit.wav)
})

test('a bad folder is reported the same way from the setting and the flag', (t) => {
  const missing = path.join(os.tmpdir(), 'tdrums-no-such-folder')
  const fromFlag = loadStartSamples(
    sampleFolder(undefined, 'tdrums-no-such-folder', os.tmpdir())!,
    KITS[0]!
  )
  t.is(fromFlag.notices.length, 2)
  t.regex(fromFlag.notices[0]!, /^Can't read .+tdrums-no-such-folder: /v)
  t.is(
    fromFlag.notices[1],
    'No matching WAV files in tdrums-no-such-folder; see the readme'
  )
  const fromSetting = loadStartSamples(
    sampleFolder(missing, undefined)!,
    KITS[0]!
  )
  t.is(fromSetting.notices[0], fromFlag.notices[0])
  t.is(
    fromSetting.notices[1],
    `No matching WAV files in the samples setting's folder, ${missing}; see the readme`
  )
  // A folder with nothing that matches a pad gets the second line alone.
  const { soft } = setUp(t)
  fs.renameSync(path.join(soft, 'kick.wav'), path.join(soft, 'thing.wav'))
  t.deepEqual(
    loadStartSamples(sampleFolder(soft, undefined)!, KITS[0]!).notices,
    [
      `No matching WAV files in the samples setting's folder, ${soft}; see the readme`,
    ]
  )
  // And one that matches loads quietly.
  fs.renameSync(path.join(soft, 'thing.wav'), path.join(soft, 'bd.wav'))
  t.deepEqual(
    loadStartSamples(sampleFolder(soft, undefined)!, KITS[0]!).notices,
    []
  )
})

test('with samples from the settings file, the kit key says where to turn them off', async (t) => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock)
  const machine = new DrumMachine({
    output,
    bank: createBank(),
    samples: loadSampleDirectory(os.tmpdir(), KITS[0]).set,
    samplesFromSettings: true,
    timers: time.timers,
  })
  const app = render(
    <App
      machine={machine}
      outputName="test"
      outputKind="silent"
      initialView="sounds"
    />
  )
  await delay(20)
  app.stdin.write(']')
  await delay(30)
  t.true(
    app
      .lastFrame()
      ?.includes(
        'Using your samples; take "samples" out of settings.json to pick a kit'
      )
  )
  app.unmount()
  const flagged = new DrumMachine({
    output,
    bank: createBank(),
    samples: loadSampleDirectory(os.tmpdir(), KITS[0]).set,
    timers: time.timers,
  })
  flagged.cycleKit(1)
  t.is(
    flagged.getState().message,
    'Using your samples; restart without --samples to pick a kit'
  )
})

test('--help lists --samples among the settings', (t) => {
  const help = spawnSync(process.execPath, [bin, '--help'], {
    encoding: 'utf8',
  })
  t.is(help.status, 0)
  t.regex(help.stdout, /--view and --samples can be kept in/v)
})
