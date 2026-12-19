import test from 'ava'
import { actionKeyLabel, applyKeysSetting } from '@gfargo/tsoundkit/keymap'
import { PADS } from '../drums/pads.js'
import { footerText } from '../ui/app.js'
import { helpSections } from '../ui/help.js'
import { APP_KEYS, KEYS } from '../ui/keys.js'

// ApplyKeysSetting changes KEYS in place; each test file runs in its own
// process, and these run one after the other.
const own = {
  ...APP_KEYS,
  pads: { keys: PADS.map((pad) => ({ char: pad.key })), label: 'play' },
}

test.serial(
  'a key from the keys setting shows in the footer and the help, and a clash is refused',
  (t) => {
    t.regex(
      footerText({ keys: 'pads', inner: 98, helpPages: undefined }),
      /Space play {2}Enter rec/v
    )

    const problems = applyKeysSetting(
      KEYS,
      { record: 'Ctrl+R', help: 'Ctrl+G', playStop: 'q' },
      { own, app: 'tDrums', source: 'settings.json' }
    )

    // The pad on Q keeps it, and says so, naming both actions.
    t.is(problems.length, 1)
    t.regex(problems[0]!, /playStop can't be on Q/v)
    t.regex(problems[0]!, /so playStop stays on Space/v)
    t.is(actionKeyLabel(KEYS, 'playStop', { first: true }), 'Space')

    const footer = footerText({ keys: 'pads', inner: 98, helpPages: undefined })
    t.regex(footer, /Ctrl\+R rec/v)
    t.regex(footer, /Ctrl\+G help/v)
    t.false(footer.includes('Enter rec'))
    t.false(footer.includes('? help'))
    t.regex(
      footerText({ keys: 'pads', inner: 30, helpPages: undefined }),
      /Ctrl\+R rec/v
    )

    const rows = helpSections().flatMap(([, keys]) => keys)
    const record = rows.find(([, what]) => what === 'record what you play')
    t.is(record?.[0], 'Ctrl+R')
  }
)

test.serial('quit and suspend can not be moved', (t) => {
  // A fresh process state is not available here, so only the problems matter.
  const problems = applyKeysSetting(
    KEYS,
    { quit: 'x', clear: 'Ctrl+C' },
    { own, app: 'tDrums', source: 'settings.json' }
  )
  t.is(problems.length, 2)
})
