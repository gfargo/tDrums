import type { Character, DrumParameters } from './synth.js'
import type { PadId } from './pads.js'

export type Kit = {
  name: string
  description: string
  character?: Character
  voices: Record<PadId, DrumParameters>
}

const circuit: Kit = {
  name: 'Circuit',
  description:
    'Analog drum machine: round kick, snappy snare, tight metal hats',
  voices: {
    kick: {
      kind: 'kick',
      pitch: 52,
      pitchStart: 165,
      pitchDecay: 0.035,
      decay: 0.32,
      click: 0.25,
      drive: 1.4,
    },
    snare: {
      kind: 'snare',
      tones: [180, 330],
      toneDecay: 0.06,
      toneLevel: 0.7,
      noiseDecay: 0.11,
      noiseLevel: 0.6,
      brightness: 1800,
    },
    clap: {
      kind: 'clap',
      frequency: 1250,
      bursts: 4,
      spacing: 0.01,
      decay: 0.12,
    },
    rim: { kind: 'rim', frequency: 1650, decay: 0.012 },
    closedHat: {
      kind: 'metal',
      ratio: 1,
      decay: 0.035,
      noise: 0.2,
      highpass: 7000,
      bell: 0,
    },
    openHat: {
      kind: 'metal',
      ratio: 1,
      decay: 0.22,
      noise: 0.2,
      highpass: 6500,
      bell: 0,
    },
    lowTom: { kind: 'tom', pitch: 95, bend: 1.5, decay: 0.2, noise: 0.15 },
    midTom: { kind: 'tom', pitch: 135, bend: 1.5, decay: 0.17, noise: 0.15 },
    highTom: { kind: 'tom', pitch: 185, bend: 1.5, decay: 0.15, noise: 0.15 },
    crash: {
      kind: 'metal',
      ratio: 1.6,
      decay: 0.75,
      noise: 0.55,
      highpass: 4500,
      bell: 0,
    },
    ride: {
      kind: 'metal',
      ratio: 1.25,
      decay: 0.6,
      noise: 0.2,
      highpass: 3500,
      bell: 0.25,
    },
    cowbell: { kind: 'cowbell', frequencies: [560, 835], decay: 0.12 },
  },
}

const studio: Kit = {
  name: 'Studio',
  description: 'Closer to a real kit: tight kick, wide snare, airy cymbals',
  character: { tone: 14_000 },
  voices: {
    kick: {
      kind: 'kick',
      pitch: 58,
      pitchStart: 120,
      pitchDecay: 0.02,
      decay: 0.14,
      click: 0.6,
      drive: 1.8,
    },
    snare: {
      kind: 'snare',
      tones: [200, 285],
      toneDecay: 0.07,
      toneLevel: 0.45,
      noiseDecay: 0.17,
      noiseLevel: 0.9,
      brightness: 1200,
    },
    clap: {
      kind: 'clap',
      frequency: 1050,
      bursts: 3,
      spacing: 0.012,
      decay: 0.16,
    },
    rim: { kind: 'rim', frequency: 1900, decay: 0.018 },
    closedHat: {
      kind: 'metal',
      ratio: 1.4,
      decay: 0.045,
      noise: 0.6,
      highpass: 8000,
      bell: 0,
    },
    openHat: {
      kind: 'metal',
      ratio: 1.4,
      decay: 0.3,
      noise: 0.6,
      highpass: 7000,
      bell: 0,
    },
    lowTom: { kind: 'tom', pitch: 82, bend: 1.25, decay: 0.32, noise: 0.35 },
    midTom: { kind: 'tom', pitch: 112, bend: 1.25, decay: 0.26, noise: 0.35 },
    highTom: { kind: 'tom', pitch: 150, bend: 1.25, decay: 0.22, noise: 0.35 },
    crash: {
      kind: 'metal',
      ratio: 1.9,
      decay: 1.1,
      noise: 0.8,
      highpass: 3800,
      bell: 0,
    },
    ride: {
      kind: 'metal',
      ratio: 1.5,
      decay: 0.9,
      noise: 0.45,
      highpass: 3000,
      bell: 0.4,
    },
    cowbell: { kind: 'cowbell', frequencies: [600, 900], decay: 0.09 },
  },
}

const dusty: Kit = {
  name: 'Dusty',
  description: 'Lo-fi: crunchy, dark and a little worn, for boom bap and beats',
  character: { drive: 2.2, tone: 6500, bits: 10, hold: 2 },
  voices: {
    ...studio.voices,
    kick: {
      kind: 'kick',
      pitch: 55,
      pitchStart: 140,
      pitchDecay: 0.03,
      decay: 0.2,
      click: 0.45,
      drive: 2.5,
    },
    snare: {
      kind: 'snare',
      tones: [190, 260],
      toneDecay: 0.08,
      toneLevel: 0.6,
      noiseDecay: 0.14,
      noiseLevel: 0.8,
      brightness: 900,
    },
    closedHat: {
      kind: 'metal',
      ratio: 1.2,
      decay: 0.04,
      noise: 0.7,
      highpass: 5000,
      bell: 0,
    },
  },
}

const boom: Kit = {
  name: 'Boom',
  description: 'Long sub kick and crisp hats, for trap and modern hip hop',
  voices: {
    ...circuit.voices,
    kick: {
      kind: 'kick',
      pitch: 46,
      pitchStart: 110,
      pitchDecay: 0.05,
      decay: 0.75,
      click: 0.2,
      drive: 1.6,
    },
    snare: {
      kind: 'snare',
      tones: [210, 340],
      toneDecay: 0.04,
      toneLevel: 0.5,
      noiseDecay: 0.09,
      noiseLevel: 0.8,
      brightness: 2500,
    },
    clap: {
      kind: 'clap',
      frequency: 1400,
      bursts: 4,
      spacing: 0.009,
      decay: 0.18,
    },
    closedHat: {
      kind: 'metal',
      ratio: 1.1,
      decay: 0.025,
      noise: 0.35,
      highpass: 8500,
      bell: 0,
    },
  },
}

export const KITS: readonly Kit[] = [circuit, studio, dusty, boom]

export const findKit = (name: string | undefined): Kit | undefined =>
  KITS.find((kit) => kit.name.toLowerCase() === name?.toLowerCase())
