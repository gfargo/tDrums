import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { commandProblem } from '@gfargo/tsoundkit/players'
import { latencyProblem } from '@gfargo/tsoundkit/settings'
import { undoBudgetProblem } from '@gfargo/tsoundkit/undo'
import { createBank, defaultBankPath, saveBank } from '../bank.js'
import { countInReason, flagProblem } from '../options.js'
import { isEmpty } from '../sequencer/pattern.js'
import {
  DEFAULT_OPTIONS,
  defaultSettingsPath,
  readSettings,
  sampleFolder,
  startOptions,
  viewReason,
  withNewBankSettings,
} from '../settings.js'

const withFile = (contents: string | undefined) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-settings-'))
  const file = path.join(folder, 'settings.json')
  if (contents !== undefined) {
    fs.writeFileSync(file, contents)
  }

  return {
    file,
    done() {
      fs.rmSync(folder, { recursive: true, force: true })
    },
  }
}

test('no settings file means no settings and nothing to report', (t) => {
  const { file, done } = withFile(undefined)
  t.deepEqual(readSettings(file), { settings: {}, problems: [] })
  done()
})

test('the settings file sets the player, latency and start-up defaults', (t) => {
  const { file, done } = withFile(
    JSON.stringify({
      output: 'sox',
      stream: 'pacat --raw --rate={rate} --channels={channels}',
      latency: 0.062,
      countIn: 2,
      undo: 10,
      view: 'steps',
      // Not tDrums settings: not read, and named so a typo is noticed.
      fontSize: 12,
      pattern: 3,
    })
  )
  t.deepEqual(readSettings(file), {
    settings: {
      output: 'sox',
      stream: 'pacat --raw --rate={rate} --channels={channels}',
      latency: 0.062,
      countIn: 2,
      undo: 10,
      view: 'steps',
    },
    problems: [
      `"fontSize" in ${file} isn't a tDrums setting, so it was skipped`,
      `"pattern" in ${file} isn't a tDrums setting, so it was skipped`,
    ],
  })
  done()
})

test('a bad value is skipped with a line saying why', (t) => {
  const { file, done } = withFile(
    JSON.stringify({
      latency: -1,
      countIn: 5,
      undo: 'lots',
      view: 'mixer',
      player: 'mpv "{file}',
      output: 'sox',
    })
  )
  const { settings, problems } = readSettings(file)
  t.deepEqual(settings, { output: 'sox' })
  t.is(problems.length, 5)
  for (const problem of problems) {
    t.true(problem.includes(file))
    t.regex(problem, /skipped$/v)
  }

  t.true(problems.some((problem) => problem.startsWith('"countIn" in')))
  t.true(
    problems.some((problem) =>
      problem.includes('must be one of: pads, steps, sounds')
    )
  )
  done()
})

test('a latency over 2 seconds in the file is skipped, as with --latency', (t) => {
  const { file, done } = withFile(JSON.stringify({ latency: 60 }))
  const { settings, problems } = readSettings(file)
  done()
  t.deepEqual(settings, {})
  t.deepEqual(problems, [
    `"latency" in ${file} must be a number of seconds from 0 to 2, so it was skipped`,
  ])
})

test('a setting that is also a flag is skipped for the reason the flag gives', (t) => {
  const values = {
    latency: 60,
    countIn: 5,
    undo: 5000,
    view: 'mixer',
    player: 'mpv "{file}',
  }
  const { file, done } = withFile(JSON.stringify(values))
  const { settings, problems } = readSettings(file)
  done()
  t.deepEqual(settings, {})
  const flags = [
    ['player', commandProblem('--player', values.player)],
    ['latency', latencyProblem(values.latency)],
    ['countIn', flagProblem('count-in', values.countIn, countInReason)],
    ['undo', undoBudgetProblem(values.undo)],
    ['view', flagProblem('view', values.view, viewReason)],
  ] as const
  t.deepEqual(
    problems,
    flags.map(
      ([name, problem]) =>
        `"${name}" in ${file} ${problem!.replace(/^--\S+ /v, '')}, so it was skipped`
    )
  )
})

test('a name that is not a setting is reported, with the one it may mean', (t) => {
  const { file, done } = withFile(
    JSON.stringify({
      'count-in': 2,
      meterOn: true,
      // eslint-disable-next-line @typescript-eslint/naming-convention
      Latency: 0.05,
      view: 'steps',
    })
  )
  const { settings, problems } = readSettings(file)
  t.deepEqual(settings, { view: 'steps' })
  t.deepEqual(problems, [
    `"count-in" (did you mean "countIn"?) in ${file} isn't a tDrums setting, so it was skipped`,
    `"meterOn" in ${file} isn't a tDrums setting, so it was skipped`,
    `"Latency" (did you mean "latency"?) in ${file} isn't a tDrums setting, so it was skipped`,
  ])
  done()
})

test('a broken settings file is reported and read as empty', (t) => {
  const { file, done } = withFile('{ "latency": ')
  const { settings, problems } = readSettings(file)
  t.deepEqual(settings, {})
  t.is(problems.length, 1)
  t.regex(problems[0]!, /isn't valid JSON/v)
  done()
})

test('flags win over the settings file, which wins over the defaults', (t) => {
  t.deepEqual(startOptions({}, {}), DEFAULT_OPTIONS)
  const settings = { latency: 0.05, view: 'sounds', countIn: 0 } as const
  const fromFile = startOptions(settings, {})
  t.is(fromFile.latency, 0.05)
  t.is(fromFile.view, 'sounds')
  t.is(fromFile.countIn, 0)
  t.is(fromFile.undo, DEFAULT_OPTIONS.undo)
  const typed = startOptions(settings, {
    latency: 0.1,
    view: undefined,
    countIn: 2,
    // Flags that aren't settings don't get in.
    kit: 'Dusty',
  } as Record<string, unknown>)
  t.is(typed.latency, 0.1)
  t.is(typed.view, 'sounds')
  t.is(typed.countIn, 2)
  t.false('kit' in typed)
})

test('tempo, swing and kit set how a new bank starts', (t) => {
  const { file, done } = withFile(
    JSON.stringify({ tempo: 92.5, swing: 58, kit: 'dusty' })
  )
  const { settings, problems } = readSettings(file)
  done()
  t.deepEqual(problems, [])
  const bank = withNewBankSettings(createBank(), settings)
  t.is(bank.tempo, 92.5)
  t.is(bank.swing, 58)
  // The kit's own name, whatever the case it was typed in.
  t.is(bank.kit, 'Dusty')
  // No settings leave the bank as it was.
  t.deepEqual(withNewBankSettings(createBank(), {}), createBank())
})

test('length sets the empty pattern of a new bank, and only that', (t) => {
  const { file, done } = withFile(JSON.stringify({ length: 32 }))
  const { settings, problems } = readSettings(file)
  done()
  t.deepEqual(problems, [])
  const fresh = createBank()
  const bank = withNewBankSettings(fresh, settings)
  const empty = fresh.patterns.findIndex((pattern) => isEmpty(pattern))
  t.not(empty, -1)
  t.is(bank.patterns[empty]!.length, 32)
  t.deepEqual(bank.patterns[empty]!.tracks, fresh.patterns[empty]!.tracks)
  // The starter patterns keep their own lengths.
  t.deepEqual(
    bank.patterns.toSpliced(empty, 1),
    fresh.patterns.toSpliced(empty, 1)
  )
})

test('length only changes a bank that is new', (t) => {
  const bin = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    'bin.js'
  )
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-length-'))
  t.teardown(() => {
    fs.rmSync(folder, { recursive: true, force: true })
  })
  const existing = path.join(folder, 'existing.json')
  saveBank(existing, createBank())
  // The size of a WAV of the empty pattern, slot 8, which grows with its
  // length.
  const exported = (bank: string, settings?: string) => {
    const home = fs.mkdtempSync(path.join(folder, 'home-'))
    if (settings !== undefined) {
      fs.mkdirSync(path.join(home, 'tdrums'))
      fs.writeFileSync(path.join(home, 'tdrums', 'settings.json'), settings)
    }

    const file = path.join(home, 'out.wav')
    const result = spawnSync(
      process.execPath,
      [bin, 'export', file, '--pattern', '8', '--bank', bank],
      {
        encoding: 'utf8',
        // eslint-disable-next-line @typescript-eslint/naming-convention
        env: { ...process.env, XDG_CONFIG_HOME: home },
      }
    )
    t.is(result.status, 0, result.stderr)
    t.is(result.stderr, '')
    return fs.statSync(file).size
  }

  const length = JSON.stringify({ length: 32 })
  const usual = exported(path.join(folder, 'plain.json'))
  t.true(exported(path.join(folder, 'new.json'), length) > usual)
  t.is(exported(existing, length), usual)
})

test('a length that is not one of the pattern lengths is skipped', (t) => {
  for (const length of [10, 0, 128, 16.5]) {
    const { file, done } = withFile(JSON.stringify({ length }))
    const { settings, problems } = readSettings(file)
    done()
    t.deepEqual(settings, {})
    t.deepEqual(problems, [
      `"length" in ${file} must be one of: 8, 12, 16, 24, 32, 48, 64, so it was skipped`,
    ])
  }
})

test('a tempo, swing or kit that is not right is skipped', (t) => {
  const { file, done } = withFile(
    JSON.stringify({ tempo: 400, swing: 80, kit: 'Jazz' })
  )
  const { settings, problems } = readSettings(file)
  done()
  t.deepEqual(settings, {})
  t.deepEqual(problems, [
    `"tempo" in ${file} must be a number of beats per minute from 30 to 300, so it was skipped`,
    `"swing" in ${file} must be a number from 50 to 75, so it was skipped`,
    `"kit" in ${file} must be one of: Circuit, Studio, Dusty, Boom, so it was skipped`,
  ])
})

test('the settings file sits next to the bank', (t) => {
  t.is(path.dirname(defaultSettingsPath()), path.dirname(defaultBankPath()))
  t.is(path.basename(defaultSettingsPath()), 'settings.json')
})

test('the samples setting is a folder: ~ is home, and others start from the settings folder', (t) => {
  const read = (samples: unknown) => {
    const { file, done } = withFile(JSON.stringify({ samples }))
    const result = readSettings(file)
    done()
    return { ...result, folder: path.dirname(file), file }
  }

  const relative = read('drums')
  t.deepEqual(relative.problems, [])
  t.is(relative.settings.samples, path.join(relative.folder, 'drums'))
  t.is(read('~/drums').settings.samples, path.join(os.homedir(), 'drums'))
  t.is(read('~').settings.samples, os.homedir())
  t.is(read('/srv/drums').settings.samples, path.resolve('/srv/drums'))
  // A name starting with ~ is a folder like any other.
  const tilde = read('~drums')
  t.is(tilde.settings.samples, path.join(tilde.folder, '~drums'))
  const empty = read('  ')
  t.deepEqual(empty.settings, {})
  t.deepEqual(empty.problems, [
    `"samples" in ${empty.file} is empty, so it was skipped`,
  ])
  t.is(read(3).settings.samples, undefined)
})

test('the click volume and export folder settings are read and checked', (t) => {
  const read = (values: Record<string, unknown>) => {
    const { file, done } = withFile(JSON.stringify(values))
    const result = readSettings(file)
    done()
    return { ...result, folder: path.dirname(file), file }
  }

  const good = read({
    clickVolume: 0.3,
    exportFolder: 'beats',
    loopReady: true,
  })
  t.deepEqual(good.problems, [])
  t.is(good.settings.clickVolume, 0.3)
  t.true(good.settings.loopReady)
  // Folders read like samples: from the settings folder, or ~ for home.
  t.is(good.settings.exportFolder, path.join(good.folder, 'beats'))
  t.is(
    read({ exportFolder: '~/beats' }).settings.exportFolder,
    path.join(os.homedir(), 'beats')
  )
  t.is(startOptions(good.settings, {}).clickVolume, 0.3)
  t.is(startOptions({}, {}).clickVolume, DEFAULT_OPTIONS.clickVolume)

  const bad = read({ clickVolume: 1.5, exportFolder: ' ', loopReady: 'yes' })
  t.deepEqual(bad.settings, {})
  t.deepEqual(bad.problems, [
    `"clickVolume" in ${bad.file} must be a number from 0 to 1, so it was skipped`,
    `"exportFolder" in ${bad.file} is empty, so it was skipped`,
    `"loopReady" in ${bad.file} must be true or false, so it was skipped`,
  ])
})

test('the flash and maxFps settings are read and checked', (t) => {
  const read = (values: Record<string, unknown>) => {
    const { file, done } = withFile(JSON.stringify(values))
    const result = readSettings(file)
    done()
    return { ...result, file }
  }

  const good = read({ flash: 0.2, maxFps: 15 })
  t.deepEqual(good.problems, [])
  t.is(good.settings.flash, 0.2)
  t.is(good.settings.maxFps, 15)

  const bad = read({ flash: 2, maxFps: 12.5 })
  t.deepEqual(bad.settings, {})
  t.deepEqual(bad.problems, [
    `"flash" in ${bad.file} must be a number of seconds from 0.02 to 0.5, so it was skipped`,
    `"maxFps" in ${bad.file} must be a whole number from 5 to 60, so it was skipped`,
  ])
  t.true(read({ maxFps: 2 }).problems[0]!.includes('from 5 to 60'))
})

test('--samples wins over the samples setting, from the folder tDrums started in', (t) => {
  t.is(sampleFolder(undefined, undefined), undefined)
  t.deepEqual(sampleFolder('/srv/drums', undefined), {
    folder: '/srv/drums',
    named: '/srv/drums',
    from: 'settings',
  })
  t.deepEqual(sampleFolder('/srv/drums', 'mine', '/home/me'), {
    folder: path.resolve('/home/me', 'mine'),
    named: 'mine',
    from: 'flag',
  })
  // The sample folder isn't one of the other start-up options.
  t.false('samples' in startOptions({ samples: '/srv/drums' }, {}))
})
