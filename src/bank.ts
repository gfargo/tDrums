import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import {
  Autosaver,
  writeFileAtomic,
  type SaveTimers,
} from '@gfargo/tsoundkit/autosave'
import { configDirectory } from '@gfargo/tsoundkit/settings'
import { defaultPadSettings, type PadSettings } from './drums/sounds.js'
import { PADS, padIndex, type PadId } from './drums/pads.js'
import {
  createPattern,
  parsePattern,
  patternFromText,
  type Pattern,
} from './sequencer/pattern.js'
import { clampSwing, clampTempo } from './sequencer/transport.js'

/**
The version of the bank file this tDrums writes. A file from a newer one
may hold things this one would lose by saving over it.
*/
export const BANK_VERSION = 1

export const PATTERN_SLOTS = 8
/**
The most patterns a song chains.
*/
export const SONG_LENGTH = 32
export const TRACKS = PADS.length

/**
Everything the user makes: patterns, tempo, swing, kit and pad settings.
Saved as JSON between sessions.
*/
export type Bank = {
  readonly version: 1
  readonly tempo: number
  readonly swing: number
  readonly kit: string
  readonly current: number
  readonly patterns: readonly Pattern[]
  /**
  The song: pattern slots (from 0) to play in order, then from the top.
  */
  readonly song: readonly number[]
  readonly pads: Readonly<Record<PadId, PadSettings>>
}

const rows = (spec: Partial<Record<PadId, string>>) =>
  Object.fromEntries(
    Object.entries(spec).map(([id, text]) => [padIndex(id as PadId), text])
  )

/**
Starter grooves, so there's something to hear on the first run.
*/
export const demoPatterns = (): Pattern[] => [
  // Four on the floor.
  patternFromText(
    TRACKS,
    rows({
      kick: 'X...x...X...x...',
      clap: '....x.......x...',
      closedHat: 'x.x.x.x.x.x.x.x.',
      openHat: '..x...x...x...x.',
    })
  ),
  // Boom bap.
  patternFromText(
    TRACKS,
    rows({
      kick: 'X......x..x.....',
      snare: '....X.......X..o',
      closedHat: 'x.x.x.x.x.x.x.xo',
      rim: '.......o........',
    })
  ),
  // Rock.
  patternFromText(
    TRACKS,
    rows({
      kick: 'X.....x.X.x.....',
      snare: '....X.......X...',
      closedHat: 'x.x.x.x.x.x.x.x.',
      crash: 'x...............',
    })
  ),
  // Breakbeat.
  patternFromText(
    TRACKS,
    rows({
      kick: 'X.x.......x.....',
      snare: '....X..o.o..X..o',
      closedHat: 'x.x.x.x.x.x.x.x.',
      openHat: '..............x.',
    })
  ),
  // Trap, two bars.
  patternFromText(
    TRACKS,
    rows({
      kick: 'X......x..x.....X.........x..x..',
      clap: '........X...............X.......',
      closedHat: 'x.x.x.xxx.x.x.x.x.x.xoxox.x.xxxx',
      openHat: '..............x...............x.',
    })
  ),
  // Bossa.
  patternFromText(
    TRACKS,
    rows({
      kick: 'x..x x..x x..x x..x',
      rim: 'x..x ..x. .x.. x...',
      closedHat: 'xxxx xxxx xxxx xxxx',
      cowbell: '.... .... .... ..o.',
    })
  ),
  // Electro.
  patternFromText(
    TRACKS,
    rows({
      kick: 'X......x..X.....',
      snare: '....X.......X...',
      clap: '....x.......x...',
      closedHat: 'xxXxxxXxxxXxxxXx',
      cowbell: '..x.....x..x....',
    })
  ),
  createPattern(TRACKS),
]

export const defaultPads = (): Record<PadId, PadSettings> =>
  Object.fromEntries(
    PADS.map((pad) => [pad.id, defaultPadSettings(pad.id)])
  ) as Record<PadId, PadSettings>

export const createBank = (kit = 'Circuit'): Bank => ({
  version: BANK_VERSION,
  tempo: 100,
  swing: 50,
  kit,
  current: 0,
  patterns: demoPatterns(),
  song: [],
  pads: defaultPads(),
})

const clamp = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value))
    : fallback

/**
Accept a bank from a saved file, repairing anything malformed or missing.
*/
export const parseBank = (value: unknown): Bank => {
  const fresh = createBank()
  if (typeof value !== 'object' || value === null) {
    return fresh
  }

  const raw = value as Record<string, unknown>
  const savedPatterns = Array.isArray(raw['patterns']) ? raw['patterns'] : []
  const savedPads =
    typeof raw['pads'] === 'object' && raw['pads'] !== null
      ? (raw['pads'] as Record<string, unknown>)
      : {}
  const pads = defaultPads()
  for (const pad of PADS) {
    const saved = savedPads[pad.id]
    if (typeof saved !== 'object' || saved === null) {
      continue
    }

    const settings = saved as Record<string, unknown>
    const base = pads[pad.id]
    pads[pad.id] = {
      level: clamp(settings['level'], 0, 1.5, base.level),
      pan: clamp(settings['pan'], -1, 1, base.pan),
      tune: Math.round(clamp(settings['tune'], -12, 12, base.tune)),
      decay: clamp(settings['decay'], 0.1, 1, base.decay),
      mute: settings['mute'] === true,
      ...(typeof settings['sample'] === 'string' &&
        settings['sample'] !== '' && { sample: settings['sample'] }),
    }
  }

  return {
    version: BANK_VERSION,
    tempo: clampTempo(clamp(raw['tempo'], 30, 300, fresh.tempo)),
    swing: clampSwing(clamp(raw['swing'], 50, 75, fresh.swing)),
    kit: typeof raw['kit'] === 'string' ? raw['kit'] : fresh.kit,
    current: Math.floor(clamp(raw['current'], 0, PATTERN_SLOTS - 1, 0)),
    patterns: Array.from({ length: PATTERN_SLOTS }, (_, index) =>
      index < savedPatterns.length
        ? parsePattern(savedPatterns[index], TRACKS)
        : createPattern(TRACKS)
    ),
    song: (Array.isArray(raw['song']) ? raw['song'] : [])
      .filter(
        (slot): slot is number =>
          Number.isSafeInteger(slot) && slot >= 0 && slot < PATTERN_SLOTS
      )
      .slice(0, SONG_LENGTH),
    pads,
  }
}

/**
Where the bank is saved: `bank.json` in tDrums's config folder, next to the
settings file. That is `$XDG_CONFIG_HOME/tdrums`, or the platform's usual
config folder.
*/
export const defaultBankPath = (
  environment: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home = os.homedir()
): string => {
  const directory = configDirectory('tdrums', { environment, platform, home })
  return (platform === 'win32' ? path.win32 : path.posix).join(
    directory,
    'bank.json'
  )
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
Why a saved file can't be a bank, or undefined when its shape is right.
Missing parts are fine: they get their defaults.
*/
export const bankShapeProblem = (value: unknown): string | undefined => {
  if (!isRecord(value)) {
    return 'it holds no bank'
  }

  if (
    value['version'] !== undefined &&
    !Number.isSafeInteger(value['version'])
  ) {
    return 'its version is not a whole number'
  }

  for (const name of ['patterns', 'song'] as const) {
    if (value[name] !== undefined && !Array.isArray(value[name])) {
      return `its ${name} are not a list`
    }
  }

  return value['pads'] === undefined || isRecord(value['pads'])
    ? undefined
    : 'its pads are not a set of pads'
}

export type LoadedBank = {
  bank: Bank
  /**
  Something to tell the user, such as a file that couldn't be read.
  */
  problem?: string
  /**
  Set when the file is from a newer tDrums: the reason not to go on, as
  saving would lose what this one doesn't know.
  */
  refused?: string
  /**
  Set when the file is there but couldn't be read, such as one tDrums has no
  permission to read: it must not be saved over.
  */
  unreadable?: boolean
  isNew: boolean
}

export const loadBank = (file: string): LoadedBank => {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    if (code === 'ENOENT') {
      return { bank: createBank(), isNew: true }
    }

    // Playing the demo is fine, but saving it would replace the user's file.
    return {
      bank: createBank(),
      isNew: false,
      unreadable: true,
      problem: `Couldn't read ${file} (${code ?? (error as Error).message}), so it's left as it is and nothing will be saved to it`,
    }
  }

  let reason: string
  try {
    const value: unknown = JSON.parse(text)
    const version = isRecord(value) ? value['version'] : undefined
    if (typeof version === 'number' && version > BANK_VERSION) {
      return {
        bank: createBank(),
        isNew: false,
        refused: `${file} was saved by a newer tDrums (bank version ${version}). Update tDrums, or use --bank to open another file.`,
      }
    }

    const problem = bankShapeProblem(value)
    if (problem === undefined) {
      return { bank: parseBank(value), isNew: false }
    }

    reason = problem
  } catch (error) {
    reason = (error as Error).message
  }

  // Keep the unreadable file, so nothing the user made is lost.
  const backup = `${file}.broken-${Date.now()}`
  try {
    fs.copyFileSync(file, backup)
  } catch {}

  return {
    bank: createBank(),
    isNew: true,
    problem: `Couldn't read ${file} (${reason}); saved a copy as ${path.basename(backup)}`,
  }
}

/**
A row without the default values at its end.
*/
const trimRow = <T>(row: readonly T[], fallback: T): T[] => {
  let end = row.length
  while (end > 0 && row[end - 1] === fallback) {
    end--
  }

  return row.slice(0, end)
}

/**
The bank as the text of its file. Patterns are stored with only their used
steps, one row per line, so the file stays small and readable. Chances,
ratchets and row lengths are saved beside the steps, only for patterns that
use them, so older versions still read the steps.
*/
export const bankText = (bank: Bank): string => {
  const compact = {
    ...bank,
    patterns: bank.patterns.map((pattern) => ({
      length: pattern.length,
      tracks: pattern.tracks.map((row) => trimRow(row, 0)),
      // Only patterns that use them save chances and ratchets.
      ...(pattern.chance && {
        chance: pattern.chance.map((row) => trimRow(row, 100)),
      }),
      ...(pattern.ratchet && {
        ratchet: pattern.ratchet.map((row) => trimRow(row, 1)),
      }),
      // Only patterns with short rows save their lengths, null for a row
      // that runs the whole pattern.
      ...(pattern.rowLength && {
        rowLength: trimRow(
          pattern.rowLength.map((length) => length ?? null),
          null
        ),
      }),
    })),
  }
  return JSON.stringify(compact, null, 2) + '\n'
}

/**
Save the bank in one step, so a crash leaves the old file or the new one.
*/
export const saveBank = (file: string, bank: Bank): void => {
  writeFileAtomic(file, bankText(bank))
}

/**
Saves the bank as you go: 800 ms after a change, and on `close()` when
quitting. A failed save goes to `onError` and is tried again at the next
change and on quit. Given the bank as it was loaded, it writes nothing until
the bank changes, and nothing at all to a file that couldn't be read.
*/
export const bankSaver = ({
  file,
  bank,
  loaded,
  onError,
  onSave,
  timers,
}: {
  readonly file: string
  /**
  The bank as it is now, asked at each save.
  */
  readonly bank: () => Bank
  readonly loaded?: LoadedBank
  readonly onError?: (error: Error) => void
  /**
  A save worked, so a problem from an earlier one is over.
  */
  readonly onSave?: () => void
  readonly timers?: SaveTimers
}): Autosaver =>
  new Autosaver({
    file,
    content: () => (loaded?.unreadable ? undefined : bankText(bank())),
    saved:
      loaded && !loaded.isNew && loaded.problem === undefined
        ? bankText(loaded.bank)
        : undefined,
    delay: 800,
    onError,
    ...(onSave !== undefined && { onSave }),
    timers,
  })
