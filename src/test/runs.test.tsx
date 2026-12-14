import test from 'ava'
import { render } from 'ink-testing-library'
import { Runs } from '../ui/runs.js'

test('text that draws the same is joined into one run', (t) => {
  const runs = new Runs()
    .add('··', { dimColor: true })
    .add(' ', { dimColor: true, bold: false })
    .add('██', { color: 'red', bold: true })
    .add('▓▓', { color: 'red', bold: true })
    .add('')
    .add('··', { dimColor: true })
  t.deepEqual(
    runs.runs.map(({ text }) => text),
    ['·· ', '██▓▓', '··']
  )
})

test('runs draw their text in order', (t) => {
  const runs = new Runs().add('K ').add('Kick', { bold: true }).add(' ··██')
  const { lastFrame } = render(runs.render())
  t.is(lastFrame(), 'K Kick ··██')
})
