import type { PadFamily } from '../drums/pads.js'

/**
The colour themes: `dark`, the terminal colours tDrums has always used,
for a dark background, and `light`, for a white or pale one.
*/
export const THEMES = ['dark', 'light'] as const
export type Theme = (typeof THEMES)[number]

/**
The light theme's colour for each terminal colour the screens use. The
plain colours are dark enough to read on white; the bright ones, used for
lit pads and highlights, are mid-tones that read on white and under black
text alike (4.5:1 or more both ways).
*/
const LIGHT: Readonly<Record<string, string>> = {
  red: '#a40e26',
  green: '#116329',
  yellow: '#7d4e00',
  blue: '#0349b4',
  magenta: '#8250df',
  cyan: '#0a6b7c',
  gray: '#57606a',
  redBright: '#e03127',
  greenBright: '#28863a',
  yellowBright: '#a16c00',
  blueBright: '#3973dd',
  magentaBright: '#a14dda',
  cyanBright: '#168293',
  // White text, used to stand out on a dark screen, is black on a pale one.
  white: 'black',
  whiteBright: 'black',
}

/**
The light theme's backgrounds, where a colour behind text differs from the
same colour as text. A lit pad puts black text on its family's colour, so
the plain colours turn to the mid-tones there, which black reads on.
*/
const LIGHT_BACKGROUND: Readonly<Record<string, string>> = {
  red: '#e03127',
  green: '#28863a',
  yellow: '#a16c00',
  blue: '#3973dd',
  magenta: '#a14dda',
  cyan: '#168293',
  whiteBright: '#d0d7de',
  gray: '#d0d7de',
}

let current: Theme = 'dark'

/**
Draw with this theme from now on. The `theme` setting does this once, as
tDrums starts.
*/
export const setTheme = (theme: Theme): void => {
  current = theme
}

/**
A colour for text in the current theme.
*/
export const ink = <C extends string | undefined>(color: C): C | string =>
  current === 'light' && color !== undefined ? (LIGHT[color] ?? color) : color

/**
A colour for a background in the current theme.
*/
export const paper = <C extends string | undefined>(color: C): C | string =>
  current === 'light' && color !== undefined
    ? (LIGHT_BACKGROUND[color] ?? LIGHT[color] ?? color)
    : color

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
