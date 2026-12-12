import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { openOutput, type AudioOutput } from '../audio/output.js'

// Finding another player when one stops is tSoundKit's job, and tested there.
// These check that tDrums passes what happens on to the app.

/**
A stream player that reads for a moment and quits the first time it runs,
and does `then` every time after.
*/
const quitsOnce = (then: string) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tdrums-switch-'))
  const mark = path.join(directory, 'ran')
  const file = path.join(directory, 'player.sh')
  fs.writeFileSync(
    file,
    [
      '#!/bin/sh',
      `if [ -e '${mark}' ]; then ${then}; fi`,
      `touch '${mark}'`,
      'exec timeout 0.6 cat > /dev/null',
      '',
    ].join('\n'),
    { mode: 0o755 }
  )
  return `sh ${file}`
}

const watch = (output: AudioOutput) => {
  const changes: Array<[string | undefined, string]> = []
  const problems: string[] = []
  const changed = new Promise<void>((resolve) => {
    output.onPlayerChange = (name, message) => {
      changes.push([name, message])
      resolve()
    }
  })
  output.onProblem = (message) => {
    problems.push(message)
  }

  return { changes, problems, changed }
}

test('a player that quits mid-session is started again, and the app told', async (t) => {
  const { output, problems: startProblems } = await openOutput({
    streamCommand: quitsOnce('exec cat > /dev/null'),
  })
  t.is(output.kind, 'stream')
  t.deepEqual(startProblems, [])
  const { changes, problems, changed } = watch(output)
  await changed
  t.deepEqual(changes, [['sh', 'sh stopped (exit code 124) and started again']])
  t.deepEqual(problems, [])
  t.is(output.name, 'sh')
  output.close()
})

test('when no player starts again, sound stops and the app gets a problem', async (t) => {
  const { output } = await openOutput({
    streamCommand: quitsOnce('exit 1'),
  })
  t.is(output.kind, 'stream')
  const { changes, problems, changed } = watch(output)
  await changed
  const message =
    "sh stopped (exit code 124) and no other player started, so there's no sound"
  t.deepEqual(changes, [[undefined, message]])
  t.deepEqual(problems, [message])
  // The clock keeps going, so patterns still run.
  const before = output.now()
  await new Promise((resolve) => {
    setTimeout(resolve, 100)
  })
  t.true(output.now() > before + 0.05)
  output.close()
})

test('a latency override holds for the player', async (t) => {
  const { output } = await openOutput({
    streamCommand: 'cat',
    latency: 0.3,
  })
  t.is(output.kind, 'stream')
  // The lead and the limiter come on top.
  t.true(output.latency > 0.3, String(output.latency))
  t.true(output.latency < 0.4, String(output.latency))
  output.close()
})
