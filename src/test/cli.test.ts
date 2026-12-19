import fs from 'node:fs'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import process from 'node:process'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'ava'
import { launchProblem } from '@gfargo/tsoundkit/launch'
import { encodeWav } from '@gfargo/tsoundkit/wav'
import { createBank, saveBank } from '../bank.js'
import { LAUNCH } from '../flags.js'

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
    /--view must be one of: pads, steps, sounds/v
  )
})

test('a flag value that is refused is named in the same words as the other apps', (t) => {
  for (const [arguments_, message] of [
    [['--kit', 'bogus'], '--kit must be one of: Circuit, Studio, Dusty, Boom'],
    [
      ['--tempo', 'fast'],
      '--tempo must be a number of beats per minute from 30 to 300',
    ],
    [
      ['--count-in', '5'],
      '--count-in must be a whole number of bars from 0 to 2',
    ],
    [['--pattern', '0'], '--pattern must be a whole number from 1 to 8'],
  ] as const) {
    const result = spawnSync(process.execPath, [cli, ...arguments_], {
      encoding: 'utf8',
    })
    t.is(result.status, 1)
    t.is(result.stderr.trim(), message)
  }
})

test('a latency over 2 seconds is refused, as in the other apps', (t) => {
  for (const latency of ['60', '2.5', '-1']) {
    const result = spawnSync(process.execPath, [cli, '--latency', latency], {
      encoding: 'utf8',
    })
    t.is(result.status, 1)
    t.is(
      result.stderr.trim(),
      '--latency must be a number of seconds from 0 to 2'
    )
  }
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

test('--help names every app --sync plays with, tBass too', (t) => {
  const help = spawnSync(process.execPath, [bin, '--help'], {
    encoding: 'utf8',
  })
  t.is(help.status, 0)
  const flag = help.stdout.slice(
    help.stdout.indexOf('--sync '),
    help.stdout.indexOf('--calibrate')
  )
  const together = help.stdout.slice(help.stdout.indexOf('Playing together'))
  for (const app of ['tPiano', 'tDrums', 'tBand', 'tBass']) {
    t.true(flag.includes(app), `--sync names ${app}`)
    t.true(together.includes(app), `Playing together names ${app}`)
  }
})

test('--help names --no-fx and says tFx must be running', (t) => {
  const help = spawnSync(process.execPath, [bin, '--help'], {
    encoding: 'utf8',
  })
  t.is(help.status, 0)
  t.regex(
    help.stdout,
    /--no-fx +Don't send to tFx \(sends only while tFx is running\)/v
  )
})

const withoutTerminal = (words: string[]) =>
  launchProblem({
    ...LAUNCH,
    words,
    stdinIsTerminal: false,
    stdoutIsTerminal: false,
  })

test('yes/no flags before export never take it as their value', (t) => {
  for (const words of [
    ['--song', 'export'],
    ['--sync', 'export'],
    ['--calibrate', 'export'],
    ['--force', 'export'],
    ['--no-sync', 'export'],
    ['--no-fx', 'export'],
    ['--fx', 'export'],
    ['--no-force', 'export', 'beat.wav'],
    ['--song', 'true', 'export'],
    ['--kit', 'Circuit', '--song', 'export'],
    ['-k', 'Circuit', 'export'],
    ['--count-in', '1', 'export'],
  ]) {
    t.is(withoutTerminal(words), undefined, words.join(' '))
  }

  // The full-screen app still needs a terminal.
  t.is(withoutTerminal([]), 'tdrums needs an interactive terminal')
  t.is(withoutTerminal(['--sync']), 'tdrums needs an interactive terminal')
  // Here `export` is the kit's name.
  t.is(
    withoutTerminal(['--kit', 'export']),
    'tdrums needs an interactive terminal'
  )
})

test('export after a yes/no flag works without a terminal', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-cli-test-'))
  t.teardown(() => {
    fs.rmSync(folder, { recursive: true, force: true })
  })
  const file = path.join(folder, 'beat.mid')
  const result = spawnSync(
    process.execPath,
    [bin, '--calibrate', 'export', file, '--bank', path.join(folder, 'b.json')],
    { encoding: 'utf8' }
  )
  t.is(result.status, 0, result.stderr)
  t.true(fs.existsSync(file))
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

test('a .mid export says nothing about samples, as MIDI has no sounds', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-cli-test-'))
  t.teardown(() => {
    fs.rmSync(folder, { recursive: true, force: true })
  })
  const bank = createBank()
  const bankFile = path.join(folder, 'bank.json')
  saveBank(bankFile, {
    ...bank,
    pads: {
      ...bank.pads,
      closedHat: {
        ...bank.pads.closedHat,
        sample: path.join(folder, 'gone.wav'),
      },
    },
  })
  const exported = (name: string) =>
    spawnSync(
      process.execPath,
      [bin, 'export', path.join(folder, name), '--bank', bankFile],
      { encoding: 'utf8' }
    )
  const midi = exported('beat.mid')
  t.is(midi.status, 0, midi.stderr)
  t.is(midi.stderr, '')
  const wav = exported('beat.wav')
  t.is(wav.status, 0, wav.stderr)
  t.regex(wav.stderr, /Using the kit's sound for Hat \(gone\.wav/v)
})

test('a .mid export reads no samples, as MIDI has no sounds', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-cli-test-'))
  t.teardown(() => {
    fs.rmSync(folder, { recursive: true, force: true })
  })
  const sample = path.join(folder, 'kick.wav')
  fs.writeFileSync(
    sample,
    encodeWav(new Float32Array(100).fill(0.5), 22_050, 1)
  )
  const bank = createBank()
  const bankFile = path.join(folder, 'bank.json')
  saveBank(bankFile, {
    ...bank,
    pads: { ...bank.pads, kick: { ...bank.pads.kick, sample } },
  })
  // Counts the WAV files read, and writes the count down on the way out.
  const counter = path.join(folder, 'count.mjs')
  fs.writeFileSync(
    counter,
    `import fs from 'node:fs'
const read = fs.readFileSync
let reads = 0
fs.readFileSync = (file, ...rest) => {
  if (String(file).endsWith('.wav')) reads++
  return read(file, ...rest)
}
process.on('exit', () => {
  const file = process.argv[process.argv.indexOf('export') + 1]
  fs.writeFileSync(file + '.reads', String(reads))
})
`
  )
  const reads = (name: string) => {
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        pathToFileURL(counter).href,
        bin,
        'export',
        path.join(folder, name),
        '--bank',
        bankFile,
      ],
      { encoding: 'utf8' }
    )
    t.is(result.status, 0, result.stderr)
    return Number(fs.readFileSync(path.join(folder, `${name}.reads`), 'utf8'))
  }

  t.is(reads('beat.mid'), 0)
  t.is(reads('beat.wav'), 1)
})

test('--song without export says where it goes', (t) => {
  const result = spawnSync(process.execPath, [cli, '--song'], {
    encoding: 'utf8',
  })
  t.is(result.status, 1)
  t.regex(result.stderr, /--song goes with export/v)
})

test('--song before export still works without a terminal', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-cli-test-'))
  t.teardown(() => {
    fs.rmSync(folder, { recursive: true, force: true })
  })
  const bankFile = path.join(folder, 'bank.json')
  saveBank(bankFile, { ...createBank(), song: [0, 1] })
  const file = path.join(folder, 'song.mid')
  const result = spawnSync(
    process.execPath,
    [bin, '--song', 'export', file, '--bank', bankFile],
    { encoding: 'utf8' }
  )
  t.is(result.status, 0, result.stderr)
  t.regex(result.stdout, /Wrote the song \(1 2\)/v)
})

/**
A config folder holding the settings (an exportFolder if given), an empty
folder to run from, and a way to run `tdrums export` from it.
*/
const exportSetup = (settings: Record<string, unknown> = {}) => {
  const made = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-export-'))
  const root = fs.realpathSync(made)
  const config = path.join(root, 'config')
  const cwd = path.join(root, 'cwd')
  fs.mkdirSync(path.join(config, 'tdrums'), { recursive: true })
  fs.mkdirSync(cwd)
  fs.writeFileSync(
    path.join(config, 'tdrums', 'settings.json'),
    JSON.stringify(settings)
  )
  const environment = Object.fromEntries([
    ...Object.entries(process.env),
    ['TSOUNDKIT_CONFIG_DIR', config],
  ])
  const run = (...names: string[]) =>
    spawnSync(
      process.execPath,
      [cli, 'export', '--bank', path.join(root, 'bank.json'), ...names],
      { cwd, encoding: 'utf8', env: environment }
    )
  return { root, config, cwd, run }
}

test('export with no name saves in the exportFolder, made if missing', (t) => {
  const { config, cwd, run } = exportSetup({ exportFolder: 'made/here' })
  const result = run()
  t.is(result.status, 0, result.stderr)
  // A relative exportFolder starts from the settings file's folder.
  const folder = path.join(config, 'tdrums', 'made', 'here')
  const files = fs.readdirSync(folder)
  t.is(files.length, 1)
  t.regex(files[0]!, /^tdrums-pattern-1-.+\.wav$/v)
  t.deepEqual(fs.readdirSync(cwd), [])
})

test('export with no name and no exportFolder saves in the current folder', (t) => {
  const { cwd, run } = exportSetup()
  const result = run()
  t.is(result.status, 0, result.stderr)
  t.regex(fs.readdirSync(cwd)[0]!, /^tdrums-pattern-1-.+\.wav$/v)
})

test('export with a name saves where it names, not in the exportFolder', (t) => {
  const unused = path.join(os.tmpdir(), 'tdrums-elsewhere-unused')
  const { root, cwd, run } = exportSetup({ exportFolder: unused })
  const result = run('mine.wav')
  t.is(result.status, 0, result.stderr)
  t.deepEqual(fs.readdirSync(cwd), ['mine.wav'])
  t.false(fs.existsSync(unused))
  const target = path.join(root, 'elsewhere.mid')
  t.is(run(target).status, 0)
  t.true(fs.existsSync(target))
  t.deepEqual(fs.readdirSync(cwd), ['mine.wav'])
})

test('a flag given twice is refused with one line and exit 2', (t) => {
  const result = spawnSync(process.execPath, [cli, '-t', '1', '-t', '2'], {
    encoding: 'utf8',
  })
  t.is(result.status, 2)
  t.is(result.stderr.trim().split('\n').length, 1)
  t.regex(result.stderr, /--tempo/v)
})

test('an unknown flag is refused with one line and exit 2', (t) => {
  const result = spawnSync(process.execPath, [cli, '--bogus'], {
    encoding: 'utf8',
  })
  t.is(result.status, 2)
  t.is(result.stderr.trim().split('\n').length, 1)
  t.regex(result.stderr, /--bogus/v)
})
