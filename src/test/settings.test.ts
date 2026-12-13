import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { defaultBankPath } from '../bank.js'
import {
  DEFAULT_OPTIONS,
  defaultSettingsPath,
  readSettings,
  startOptions,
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
      theme: 'dark',
      tempo: 140,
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
      `"theme" in ${file} isn't a tDrums setting, so it was skipped`,
      `"tempo" in ${file} isn't a tDrums setting, so it was skipped`,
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
      problem.includes('needs one of: pads, steps, sounds')
    )
  )
  done()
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

test('the settings file sits next to the bank', (t) => {
  t.is(path.dirname(defaultSettingsPath()), path.dirname(defaultBankPath()))
  t.is(path.basename(defaultSettingsPath()), 'settings.json')
})
