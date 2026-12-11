import type { Bank } from './bank.js'
import { PADS } from './drums/pads.js'
import { getStep, levelGain, type Level } from './sequencer/pattern.js'

export type Hit = {
  track: number
  level: Level
  gain: number
  pan: number
  chokeGroup?: string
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
Every hit a pattern plays on one step, skipping muted tracks.
*/
export const hitsAt = (
  bank: Bank,
  patternIndex: number,
  step: number
): Hit[] => {
  const pattern = bank.patterns[patternIndex]
  if (!pattern) {
    return []
  }

  const hits: Hit[] = []
  for (const [track, pad] of PADS.entries()) {
    const level = getStep(pattern, track, step)
    if (level > 0 && !bank.pads[pad.id].mute) {
      hits.push(padHit(bank, track, level))
    }
  }

  return hits
}
