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
