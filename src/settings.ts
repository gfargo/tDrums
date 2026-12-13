import { commandProblem } from '@gfargo/tsoundkit/players'
import {
  loadSettings,
  mergeOptions,
  settingsPath,
  SHARED_SETTINGS,
  type SettingValues,
} from '@gfargo/tsoundkit/settings'
import { DEFAULT_UNDO_STEPS, undoBudgetProblem } from '@gfargo/tsoundkit/undo'
import { checkSeconds, checkWholeNumber } from './options.js'
import { VIEWS, type View } from './ui/controls.js'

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
} as const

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
}

export const DEFAULT_OPTIONS: StartOptions = {
  output: undefined,
  stream: undefined,
  player: undefined,
  latency: undefined,
  countIn: 1,
  undo: DEFAULT_UNDO_STEPS,
  view: 'pads',
}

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
}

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
      settings[name] = value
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
  const typed = Object.fromEntries(
    Object.keys(DEFAULT_OPTIONS).map((name) => [
      name,
      flags[name as keyof StartOptions],
    ])
  ) as Partial<StartOptions>
  return mergeOptions(DEFAULT_OPTIONS, settings as Partial<StartOptions>, typed)
}
