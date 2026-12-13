import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import { BANK_VERSION, bankShapeProblem, loadBank } from '../bank.js'

const withBank = (contents: string) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-bank-'))
  const file = path.join(folder, 'bank.json')
  fs.writeFileSync(file, contents)
  return {
    folder,
    file,
    backups: () =>
      fs.readdirSync(folder).filter((name) => name.includes('.broken-')),
    done() {
      fs.rmSync(folder, { recursive: true, force: true })
    },
  }
}

test('a bank from a newer tDrums is refused, not read and saved over', (t) => {
  const newer = JSON.stringify({
    version: BANK_VERSION + 1,
    tempo: 140,
    patterns: [],
    scenes: ['a field this tDrums does not know'],
  })
  const { file, backups, done } = withBank(newer)
  const loaded = loadBank(file)
  t.regex(loaded.refused ?? '', /saved by a newer tDrums \(bank version 2\)/v)
  t.regex(loaded.refused ?? '', /--bank/v)
  t.is(loaded.problem, undefined)
  t.deepEqual(backups(), [])
  t.is(fs.readFileSync(file, 'utf8'), newer)
  done()
})

const holdsNoBank = test.macro({
  exec(t, contents: string) {
    const { file, folder, backups, done } = withBank(contents)
    const loaded = loadBank(file)
    t.true(loaded.isNew)
    t.regex(loaded.problem ?? '', /^Couldn't read .*; saved a copy as /v)
    const [backup] = backups()
    t.is(backups().length, 1)
    t.is(fs.readFileSync(path.join(folder, backup!), 'utf8'), contents)
    done()
  },
  title: (_, contents: string) =>
    `a file holding ${contents} is kept as a copy and reported`,
})

for (const contents of ['[]', '"bank"', '{"patterns": {}}', '{"song": 3}']) {
  test(holdsNoBank, contents)
}

test('the shape of a bank is checked, and missing parts are fine', (t) => {
  t.is(bankShapeProblem({}), undefined)
  t.is(
    bankShapeProblem({ version: 1, patterns: [], song: [], pads: {} }),
    undefined
  )
  t.is(bankShapeProblem([]), 'it holds no bank')
  t.is(bankShapeProblem(null), 'it holds no bank')
  t.is(
    bankShapeProblem({ version: 'one' }),
    'its version is not a whole number'
  )
  t.is(bankShapeProblem({ patterns: 'x' }), 'its patterns are not a list')
  t.is(bankShapeProblem({ pads: [] }), 'its pads are not a set of pads')
})

test('tdrums stops with a message rather than open a newer bank', (t) => {
  const bin = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    'bin.js'
  )
  const { folder, file, done } = withBank(
    JSON.stringify({ version: BANK_VERSION + 1 })
  )
  const result = spawnSync(
    process.execPath,
    [bin, 'export', path.join(folder, 'out.mid'), '--bank', file],
    {
      encoding: 'utf8',
      // eslint-disable-next-line @typescript-eslint/naming-convention
      env: { ...process.env, XDG_CONFIG_HOME: folder },
    }
  )
  t.is(result.status, 1)
  t.regex(result.stderr, /was saved by a newer tDrums/v)
  t.false(fs.existsSync(path.join(folder, 'out.mid')))
  done()
})
