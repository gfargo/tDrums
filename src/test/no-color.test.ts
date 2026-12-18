import { spawnSync } from 'node:child_process'
import process from 'node:process'
import test from 'ava'

/**
Draw the Steps grid with the playhead on step 6 in a fresh process, where
NO_COLOR is read as the modules load.
*/
const drawGrid = (environment: Record<string, string>) => {
  const grid = new URL('../ui/grid.js', import.meta.url).href
  const bank = new URL('../bank.js', import.meta.url).href
  const script = `
    import React from 'react'
    import { render } from 'ink-testing-library'
    const { default: Grid } = await import(${JSON.stringify(grid)})
    const { createBank } = await import(${JSON.stringify(bank)})
    const { patterns, pads } = createBank()
    const app = render(React.createElement(Grid, {
      pattern: patterns[0], cursor: undefined, playhead: 5,
      active: new Set(), settings: pads, firstStep: 0, steps: 16,
    }))
    process.stdout.write(app.lastFrame())
    process.exit(0)
  `
  return spawnSync(
    process.execPath,
    ['--no-warnings', '--input-type=module', '-e', script],
    {
      encoding: 'utf8',
      // eslint-disable-next-line @typescript-eslint/naming-convention
      env: { ...process.env, FORCE_COLOR: '1', ...environment },
    }
  ).stdout
}

test('without colours the playhead is underlined, not only bold', (t) => {
  // eslint-disable-next-line @typescript-eslint/naming-convention
  const plain = drawGrid({ NO_COLOR: '1' })
  // ESC [4m: underline.
  t.true(plain.includes('\u{1B}[4m'), plain)
  // eslint-disable-next-line @typescript-eslint/naming-convention
  const coloured = drawGrid({ NO_COLOR: '' })
  t.false(coloured.includes('\u{1B}[4m'), coloured)
})
