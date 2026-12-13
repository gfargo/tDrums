import fs from 'node:fs'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import process from 'node:process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'ava'

const cli = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'cli.js'
)

test('an unknown --view is refused with a clear message', (t) => {
  const result = spawnSync(process.execPath, [cli, '--view', 'bogus'], {
    encoding: 'utf8',
  })
  t.is(result.status, 1)
  t.regex(
    result.stderr + result.stdout,
    /--view needs one of: pads, steps, sounds/v
  )
})

const bin = path.join(path.dirname(cli), 'bin.js')

test('without a terminal, the app says so and stops', (t) => {
  const result = spawnSync(process.execPath, [bin], { encoding: 'utf8' })
  t.is(result.status, 1)
  t.is(result.stderr.trim(), 'tdrums needs an interactive terminal')
})

test('--version and --help work without a terminal', (t) => {
  const version = spawnSync(process.execPath, [bin, '--version'], {
    encoding: 'utf8',
  })
  t.is(version.status, 0)
  t.regex(version.stdout, /^\d+\.\d+\.\d+/v)
  const help = spawnSync(process.execPath, [bin, '--help'], {
    encoding: 'utf8',
  })
  t.is(help.status, 0)
  t.regex(help.stdout, /tdrums export/v)
})

test('--help says where the settings file is', (t) => {
  const help = spawnSync(process.execPath, [bin, '--help'], {
    encoding: 'utf8',
    // eslint-disable-next-line @typescript-eslint/naming-convention
    env: { ...process.env, XDG_CONFIG_HOME: '/somewhere' },
  })
  t.is(help.status, 0)
  t.true(
    help.stdout.includes(path.join('/somewhere', 'tdrums', 'settings.json'))
  )
})

test('export works without a terminal', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-cli-test-'))
  const file = path.join(folder, 'beat.mid')
  const result = spawnSync(process.execPath, [bin, 'export', file], {
    encoding: 'utf8',
  })
  t.is(result.status, 0)
  t.true(fs.existsSync(file))
  fs.rmSync(folder, { recursive: true, force: true })
})
