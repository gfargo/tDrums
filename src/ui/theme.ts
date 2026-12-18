import type { PadFamily } from '../drums/pads.js'

import { ink, paper } from '@gfargo/tsoundkit/theme'

/**
The colours come from tSoundKit's shared theme, so every app draws a light
background the same way. `setTheme` is called once as tDrums starts, with
the `theme` setting or what `detectTheme` found.
*/
export {
  ink,
  paper,
  setTheme,
  THEME_SETTINGS,
  THEMES,
  type Theme,
  type ThemeSetting,
} from '@gfargo/tsoundkit/theme'

const DARK_FAMILY: Record<PadFamily, string> = {
  kick: 'red',
  snare: 'yellow',
  hat: 'cyan',
  tom: 'magenta',
  cymbal: 'blue',
  perc: 'green',
}

const DARK_FAMILY_BRIGHT: Record<PadFamily, string> = {
  kick: 'redBright',
  snare: 'yellowBright',
  hat: 'cyanBright',
  tom: 'magentaBright',
  cymbal: 'blueBright',
  perc: 'greenBright',
}

// Each read goes through the theme, so the screens need no changes.
const themed = (
  colors: Record<PadFamily, string>,
  draw: (color: string) => string = ink
) =>
  new Proxy(colors, {
    get: (target, family) => draw(target[family as PadFamily]),
  })

export const FAMILY_COLOR: Record<PadFamily, string> = themed(DARK_FAMILY)

export const FAMILY_BRIGHT: Record<PadFamily, string> =
  themed(DARK_FAMILY_BRIGHT)

/**
Each family's colour behind text, as on a lit pad.
*/
export const FAMILY_PAPER: Record<PadFamily, string> = themed(
  DARK_FAMILY,
  paper
)
