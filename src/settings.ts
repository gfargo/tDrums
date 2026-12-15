import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { commandProblem } from '@gfargo/tsoundkit/players'
import {
  loadSettings,
  mergeOptions,
  settingsPath,
  SHARED_SETTINGS,
  type SettingValues,
} from '@gfargo/tsoundkit/settings'
import { DEFAULT_UNDO_STEPS, undoBudgetProblem } from '@gfargo/tsoundkit/undo'
import type { Bank } from './bank.js'
import { findKit, KITS, type Kit } from './drums/kits.js'
import { loadSampleDirectory, type SoundSet } from './drums/sounds.js'
import { PAD_LAYOUTS, PADS } from './drums/pads.js'
import {
  DEFAULT_CLICK_VOLUME,
  MAX_FLASH_SECONDS,
  MIN_FLASH_SECONDS,
} from './machine.js'
import { checkSeconds, checkWholeNumber } from './options.js'
import { isEmpty, LENGTHS } from './sequencer/pattern.js'
import {
  clampSwing,
  clampTempo,
  MAX_TEMPO,
  MIN_TEMPO,
} from './sequencer/transport.js'
import { VIEWS, type View } from './ui/controls.js'
import { padKeysProblem } from './ui/keys.js'
import { THEMES, type Theme } from './ui/theme.js'

/**
The settings tDrums reads from its settings file: the sound output and
latency every app shares, and tDrums's own start-up defaults. Patterns,
the tempo and the kit live in the bank, which remembers them between runs.
*/
export const SETTINGS_SCHEMA = {
  ...SHARED_SETTINGS,
  countIn: 'number',
  undo: 'number',
  view: 'string',
  padKeys: 'string',
  theme: 'string',
  samples: 'string',
  clickVolume: 'number',
  flash: 'number',
  maxFps: 'number',
  exportFolder: 'string',
  loopReady: 'boolean',
  tempo: 'number',
  swing: 'number',
  kit: 'string',
  length: 'number',
} as const

/**
The fewest and most frames a second the maxFps setting allows: below 5 the
playhead skips steps at most tempos, and terminals rarely draw faster than
60.
*/
export const MIN_FPS = 5
export const MAX_FPS = 60

export type Settings = SettingValues<typeof SETTINGS_SCHEMA>

/**
The options the settings file and the flags both set.
*/
export type StartOptions = {
  output: string | undefined
  stream: string | undefined
  player: string | undefined
  latency: number | undefined
  countIn: number
  undo: number
  view: View
  clickVolume: number
}

export const DEFAULT_OPTIONS: StartOptions = {
  output: undefined,
  stream: undefined,
  player: undefined,
  latency: undefined,
  countIn: 1,
  undo: DEFAULT_UNDO_STEPS,
  view: 'pads',
  clickVolume: DEFAULT_CLICK_VOLUME,
}

const layoutKeys = (value: string): readonly string[] | undefined =>
  Object.entries(PAD_LAYOUTS).find(
    ([name]) => name === value.toLowerCase()
  )?.[1]

/**
The pad keys the padKeys setting names, one for each track in order: a
layout's, or its own. Undefined leaves the keys as they are.
*/
export const padKeysFor = (
  value: string | undefined
): readonly string[] | undefined =>
  value === undefined ? undefined : (layoutKeys(value) ?? [...value])

/**
Where tDrums keeps its settings: `settings.json` next to the bank, in
`$XDG_CONFIG_HOME/tdrums`, or the platform's usual config folder.
*/
export const defaultSettingsPath = (): string => settingsPath('tdrums')

/**
Why a value can't be used, with the flag's name in front, or undefined.
The same checks as the flags, so the file and the flags agree.
*/
const checks: {
  readonly [K in keyof Settings]: (value: Settings[K]) => string | undefined
} = {
  output: () => undefined,
  stream: (value) => commandProblem('--stream', value),
  player: (value) => commandProblem('--player', value),
  latency: (value) => checkSeconds('latency', value),
  countIn: (value) => checkWholeNumber('count-in', value, 0, 2),
  undo: (value) => (value === undefined ? undefined : undoBudgetProblem(value)),
  view: (value) =>
    value === undefined || VIEWS.includes(value as View)
      ? undefined
      : `--view needs one of: ${VIEWS.join(', ')}`,
  padKeys(value) {
    if (value === undefined || layoutKeys(value) !== undefined) {
      return undefined
    }

    return [...value].length === PADS.length
      ? padKeysProblem([...value])
      : `--padKeys needs ${Object.keys(PAD_LAYOUTS)
          .map((name) => `"${name}"`)
          .join(' or ')}, or ${PADS.length} keys, one for each pad`
  },
  theme: (value) =>
    value === undefined || THEMES.includes(value as Theme)
      ? undefined
      : `--theme needs one of: ${THEMES.join(', ')}`,
  samples: (value) =>
    value?.trim() === '' ? '--samples needs a folder' : undefined,
  clickVolume: (value) =>
    value === undefined || (Number.isFinite(value) && value >= 0 && value <= 1)
      ? undefined
      : '--clickVolume needs a number from 0 to 1',
  flash: (value) =>
    value === undefined ||
    (Number.isFinite(value) &&
      value >= MIN_FLASH_SECONDS &&
      value <= MAX_FLASH_SECONDS)
      ? undefined
      : `--flash needs a number of seconds, ${MIN_FLASH_SECONDS} to ${MAX_FLASH_SECONDS}`,
  maxFps: (value) => checkWholeNumber('maxFps', value, MIN_FPS, MAX_FPS),
  exportFolder: (value) =>
    value?.trim() === '' ? '--exportFolder needs a folder' : undefined,
  // The loader already turns down anything but true or false.
  loopReady: () => undefined,
  tempo: (value) =>
    value === undefined ||
    (Number.isFinite(value) && value >= MIN_TEMPO && value <= MAX_TEMPO)
      ? undefined
      : `--tempo needs a number of beats per minute, ${MIN_TEMPO} to ${MAX_TEMPO}`,
  swing: (value) =>
    value === undefined ||
    (Number.isFinite(value) && value >= 50 && value <= 75)
      ? undefined
      : '--swing needs a number from 50 to 75',
  kit: (value) =>
    value === undefined || findKit(value) !== undefined
      ? undefined
      : `--kit needs one of: ${KITS.map((kit) => kit.name).join(', ')}`,
  length: (value) =>
    value === undefined || LENGTHS.includes(value as (typeof LENGTHS)[number])
      ? undefined
      : `--length needs a number of steps: ${LENGTHS.join(', ')}`,
}

/**
The settings that name a folder, read the same way as `samples`.
*/
const FOLDER_SETTINGS = new Set(['samples', 'exportFolder'])

/**
The setting a name that isn't one was probably meant to be, such as
`countIn` for `count-in` or `CountIn`, or undefined.
*/
const meantSetting = (name: string): string | undefined => {
  const plain = name.replaceAll(/[\s\-_]/gv, '').toLowerCase()
  return Object.keys(SETTINGS_SCHEMA).find(
    (setting) => setting.toLowerCase() === plain
  )
}

/**
A folder named in the settings file, as a full path: `~` is the home
folder, and a relative path starts from the settings file's own folder, so
it means the same wherever tDrums is started.
*/
const settingFolder = (value: string, file: string): string => {
  const fromHome =
    value === '~' || value.startsWith('~/') || value.startsWith('~\\')
  return fromHome
    ? path.join(os.homedir(), value.slice(1))
    : path.resolve(path.dirname(file), value)
}

/**
Read the settings file. A missing file gives no settings and no problems;
a broken file, a value that isn't right, or a name that isn't a setting is
named in `problems` (one line each, to show on start-up) and left out, so
its default is used.
*/
export const readSettings = (
  file: string
): { settings: Settings; problems: string[] } => {
  const { values, raw, problems } = loadSettings(file, SETTINGS_SCHEMA)
  for (const name of Object.keys(raw)) {
    if (Object.hasOwn(SETTINGS_SCHEMA, name)) {
      continue
    }

    const meant = meantSetting(name)
    // The guess comes first, so a narrow window still shows it.
    const hint = meant === undefined ? '' : ` (did you mean "${meant}"?)`
    problems.push(
      `"${name}"${hint} in ${file} isn't a tDrums setting, so it was skipped`
    )
  }

  const settings: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(values)) {
    const check = checks[name as keyof Settings] as (
      value: unknown
    ) => string | undefined
    const problem = check(value)
    if (problem === undefined) {
      settings[name] = FOLDER_SETTINGS.has(name)
        ? settingFolder(value as string, file)
        : value
    } else {
      problems.push(
        `${problem.replace(/^--\S+/v, () => `"${name}" in ${file}`)}, so it was skipped`
      )
    }
  }

  return { settings, problems }
}

/**
The options to start with: tDrums's defaults, then the settings file, then
the flags that were typed. Flags left out don't count.
*/
export const startOptions = (
  settings: Settings,
  flags: Partial<Record<keyof StartOptions, unknown>>
): StartOptions => {
  // Only the options: the sample folder is worked out on its own, by
  // sampleFolder.
  const pick = (from: Partial<Record<string, unknown>>) =>
    Object.fromEntries(
      Object.keys(DEFAULT_OPTIONS).map((name) => [name, from[name]])
    ) as Partial<StartOptions>
  return mergeOptions(DEFAULT_OPTIONS, pick(settings), pick(flags))
}

/**
The sample folder to load, and where it was named: `--samples` (from the
folder tDrums started in) wins over the `samples` setting. `named` is the
folder as the player wrote it. Undefined when neither names one.
*/
export const sampleFolder = (
  setting: string | undefined,
  flag: string | undefined,
  cwd = process.cwd()
): SampleFolder | undefined => {
  if (flag !== undefined) {
    return { folder: path.resolve(cwd, flag), named: flag, from: 'flag' }
  }

  return setting === undefined
    ? undefined
    : { folder: setting, named: setting, from: 'settings' }
}

export type SampleFolder = {
  folder: string
  named: string
  from: 'flag' | 'settings'
}

/**
Load the sample folder for the start, over `kit`, with the lines to show
about it: the files that couldn't be used, and a note when nothing in it
matched a pad. A folder that can't be read is reported, not a reason to
stop, whichever way it was named.
*/
export const loadStartSamples = (
  { folder, named, from }: SampleFolder,
  kit: Kit
): { set: SoundSet; notices: string[] } => {
  const { set, found, problems } = loadSampleDirectory(folder, kit)
  const notices = [...problems]
  if (found.length === 0) {
    // The setting comes first, so a narrow window still shows where the
    // folder was named.
    const where = from === 'settings' ? "the samples setting's folder, " : ''
    notices.push(`No matching WAV files in ${where}${named}; see the readme`)
  }

  return { set, notices }
}

/**
A new bank with the tempo, swing and kit the settings file starts one
with, and its empty patterns at the length it names; the starter patterns
keep their own. A bank that already exists keeps its own: it remembers
them.
*/
export const withNewBankSettings = (
  bank: Bank,
  {
    tempo,
    swing,
    kit,
    length,
  }: Pick<Settings, 'tempo' | 'swing' | 'kit' | 'length'>
): Bank => ({
  ...bank,
  ...(tempo !== undefined && { tempo: clampTempo(tempo) }),
  ...(swing !== undefined && { swing: clampSwing(swing) }),
  ...(kit !== undefined && { kit: findKit(kit)?.name ?? bank.kit }),
  ...(length !== undefined && {
    patterns: bank.patterns.map((pattern) =>
      isEmpty(pattern) ? { ...pattern, length } : pattern
    ),
  }),
})
