/**
Each kit's sounds, a folder of WAV files as a kit, and a pad's tune and
decay. They come from tSoundKit, shared with tBand. This file keeps the old
import path: the site demos import dist/drums/sounds.js.
*/
export {
  defaultPadSettings,
  kitSounds,
  cachedKitSounds,
  storeKitSounds,
  MAX_SAMPLE_SECONDS,
  loadSample,
  loadSampleDirectory,
  tuneSound,
  TunedSounds,
  shapeSound,
  type SoundSet,
  type PadSettings,
  type LoadedSamples,
  type Later,
} from '@gfargo/tsoundkit/drums'
