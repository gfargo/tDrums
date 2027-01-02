import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test, { type ExecutionContext } from 'ava'
import { temporaryFolder } from '@gfargo/tsoundkit/testing'
import {
  BANK_VERSION,
  bankSaver,
  bankShapeProblem,
  createBank,
  loadBank,
} from '../bank.js'

const withBank = (contents: string) => {
  const folder = temporaryFolder('tdrums-bank-')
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
  t.regex(
    loaded.refused ?? '',
    /A newer tDrums saved the patterns; update tDrums to open the file, or use --bank/v
  )
  t.regex(loaded.refused ?? '', /--bank/v)
  t.false((loaded.refused ?? '').includes('started fresh'))
  t.true(loaded.keep)
  t.deepEqual(backups(), [])
  t.is(fs.readFileSync(file, 'utf8'), newer)
  done()
})

const holdsNoBank = test.macro({
  exec(t, contents: string) {
    const { file, folder, backups, done } = withBank(contents)
    const loaded = loadBank(file)
    t.true(loaded.isNew)
    t.regex(
      loaded.problem ?? '',
      /^Couldn't read the patterns; the old file is kept aside as bank\.broken-\d{8}-\d{6}\.json, and tDrums started fresh\. /v
    )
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

test('a bank that opens and is quit unchanged is not written again', (t) => {
  // Not laid out as tDrums would write it, so a save would show.
  const contents = JSON.stringify({ ...createBank(), tempo: 97 })
  const { file, done } = withBank(contents)
  const loaded = loadBank(file)
  const saver = bankSaver({ file, bank: () => loaded.bank, loaded })
  saver.change()
  saver.close()
  t.is(saver.saves, 0)
  t.is(fs.readFileSync(file, 'utf8'), contents)
  done()
})

test('a bank that changed is still saved on quit', (t) => {
  const { file, done } = withBank(JSON.stringify(createBank()))
  const loaded = loadBank(file)
  const saver = bankSaver({
    file,
    bank: () => ({ ...loaded.bank, tempo: 133 }),
    loaded,
  })
  saver.close()
  t.is(loadBank(file).bank.tempo, 133)
  done()
})

const keepsUnreadable = (t: ExecutionContext, file: string, code: RegExp) => {
  const loaded = loadBank(file)
  t.true(loaded.isNew)
  t.true(loaded.keep)
  t.regex(loaded.problem ?? '', code)
  const saver = bankSaver({
    file,
    bank: () => ({ ...loaded.bank, tempo: 150 }),
    loaded,
  })
  saver.change()
  saver.close()
  t.is(saver.saves, 0)
  t.is(saver.problem, undefined)
}

// Root and Windows can read a file without permission to.
const withPermissions =
  process.platform === 'win32' || process.getuid?.() === 0 ? test.skip : test

withPermissions(
  'a bank file tDrums may not read is reported and not saved over',
  (t) => {
    const contents = JSON.stringify({ ...createBank(), tempo: 173 })
    const { file, done } = withBank(contents)
    fs.chmodSync(file, 0o000)
    try {
      keepsUnreadable(t, file, /no permission/v)
    } finally {
      fs.chmodSync(file, 0o644)
    }

    t.is(fs.readFileSync(file, 'utf8'), contents)
    done()
  }
)

test('a folder where the bank should be is reported and left alone', (t) => {
  const { folder, file, done } = withBank('')
  fs.rmSync(file)
  fs.mkdirSync(file)
  fs.writeFileSync(path.join(file, 'notes.txt'), 'mine')
  keepsUnreadable(t, file, /a folder/v)
  t.deepEqual(fs.readdirSync(file), ['notes.txt'])
  t.deepEqual(fs.readdirSync(folder), ['bank.json'])
  done()
})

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
  t.regex(
    result.stderr,
    /A newer tDrums saved the patterns.*tDrums stopped and left .* as it is/v
  )
  t.false(fs.existsSync(path.join(folder, 'out.mid')))
  done()
})
