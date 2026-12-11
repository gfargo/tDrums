import type { PadFamily } from '../drums/pads.js'

export const FAMILY_COLOR: Record<PadFamily, string> = {
  kick: 'red',
  snare: 'yellow',
  hat: 'cyan',
  tom: 'magenta',
  cymbal: 'blue',
  perc: 'green',
}

export const FAMILY_BRIGHT: Record<PadFamily, string> = {
  kick: 'redBright',
  snare: 'yellowBright',
  hat: 'cyanBright',
  tom: 'magentaBright',
  cymbal: 'blueBright',
  perc: 'greenBright',
}
