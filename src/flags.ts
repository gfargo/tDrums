/**
The command-line flags, as meow reads them. `bin.ts` gives the same list to
the launch check, so a yes/no flag such as `--song` is never taken to need
the word after it.
*/
export const FLAGS = {
  kit: { type: 'string', shortFlag: 'k' },
  tempo: { type: 'number', shortFlag: 't' },
  pattern: { type: 'number', shortFlag: 'p' },
  view: { type: 'string' },
  samples: { type: 'string' },
  slices: { type: 'string' },
  bank: { type: 'string' },
  output: { type: 'string' },
  stream: { type: 'string' },
  player: { type: 'string' },
  latency: { type: 'number' },
  loops: { type: 'number', default: 1 },
  // Left without defaults, so the settings file can set them.
  countIn: { type: 'number' },
  undo: { type: 'number' },
  force: { type: 'boolean', default: false },
  song: { type: 'boolean', default: false },
  loopReady: { type: 'boolean' },
  sync: { type: 'boolean', default: false },
  midi: { type: 'string' },
  calibrate: { type: 'boolean', default: false },
  fx: { type: 'boolean', default: true },
} as const

/**
What the launch check needs to know: `export` prints or writes a file and
exits, so it works in a script, and which flags take no value.
*/
export const LAUNCH = {
  name: 'tdrums',
  plainCommands: ['export'],
  flags: FLAGS,
} as const
