import { noise } from '@gfargo/tsoundkit/dsp'
import type { Bank } from './bank.js'
import { PADS } from './drums/pads.js'
import {
  getChance,
  getRatchet,
  getStep,
  levelGain,
  rowStep,
  type Level,
} from './sequencer/pattern.js'

export type Hit = {
  track: number
  level: Level
  gain: number
  pan: number
  chokeGroup?: string
  /**
  Quick hits to play, spread evenly through the step. 1 when left out.
  */
  ratchet?: number
}

/**
What a pad sounds like at a level, with its mix settings applied.
*/
export const padHit = (bank: Bank, track: number, level: Level): Hit => {
  const pad = PADS[track]!
  const settings = bank.pads[pad.id]
  return {
    track,
    level,
    gain: levelGain(level) * pad.level * settings.level,
    pan: settings.pan,
    chokeGroup: pad.chokeGroup,
  }
}

/**
Every hit a pattern plays on one of its steps, skipping muted tracks and
the steps whose chance doesn't come up this time. Each row plays its own
step: a short row has started again by then. `random` gives numbers from 0 to 1;
it's only asked about steps with a chance under 100 %.
*/
export const hitsAt = (
  bank: Bank,
  patternIndex: number,
  step: number,
  random: () => number = Math.random
): Hit[] => {
  const pattern = bank.patterns[patternIndex]
  if (!pattern) {
    return []
  }

  const hits: Hit[] = []
  for (const [track, pad] of PADS.entries()) {
    // A row shorter than the pattern plays its own steps over again.
    const own = rowStep(pattern, track, step)
    const level = getStep(pattern, track, own)
    if (level === 0 || bank.pads[pad.id].mute) {
      continue
    }

    const chance = getChance(pattern, track, own)
    if (chance < 100 && random() * 100 >= chance) {
      continue
    }

    const ratchet = getRatchet(pattern, track, own)
    const hit = padHit(bank, track, level)
    hits.push(ratchet > 1 ? { ...hit, ratchet } : hit)
  }

  return hits
}

/**
A repeatable stream of numbers from 0 to 1, so an export plays the same
chances every time it's written.
*/
export const seededRandom = (seed = 1): (() => number) => {
  const next = noise(seed)
  return () => (next() + 1) / 2
}

/**
When each of a hit's quick hits comes, as fractions of the step: 0, then
1/n, 2/n and so on.
*/
export const ratchetOffsets = (hit: Hit): number[] =>
  Array.from(
    { length: hit.ratchet ?? 1 },
    (_, index) => index / (hit.ratchet ?? 1)
  )
