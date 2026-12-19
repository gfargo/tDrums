#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { render } from 'ink'
import { KITTY_KEYBOARD } from '@gfargo/tsoundkit/keys'
import { applyKeysSetting } from '@gfargo/tsoundkit/keymap'
import { runUntilExit } from '@gfargo/tsoundkit/terminal'
import { fileStamp } from '@gfargo/tsoundkit/midi'
import { commandProblem } from '@gfargo/tsoundkit/players'
import {
  DEFAULT_UNDO_STEPS,
  MAX_UNDO_STEPS,
  undoBudgetProblem,
} from '@gfargo/tsoundkit/undo'
import { listSampleSets, noSetsText } from '@gfargo/tsoundkit/sample-sets'
import { latencyProblem, updateSettings } from '@gfargo/tsoundkit/settings'
import { slicesDirectory } from '@gfargo/tsoundkit/slices'
import { joinSync } from '@gfargo/tsoundkit/sync'
import { checkTerminal, readFlags } from '@gfargo/tsoundkit/cli'
import meow from 'meow'
import React from 'react'
import { detectTheme } from '@gfargo/tsoundkit/theme'
import { openOutput, StreamOutput } from './audio/output.js'
import { Calibration } from './calibrate.js'
import {
  bankSaver,
  defaultBankPath,
  loadBank,
  PATTERN_SLOTS,
  type Bank,
} from './bank.js'
import { createWorkerKitLoader, preloadStartKit } from './drums/kit-loader.js'
import { findKit, KITS } from './drums/kits.js'
import { PADS, setPadKeys } from './drums/pads.js'
import { APP_KEYS, KEYS } from './ui/keys.js'
import { sampleProblemText, withPadSamples } from './drums/pad-samples.js'
import {
  findSliceSet,
  padsWithSet,
  setLoadedText,
  sliceSetFiles,
} from './drums/slice-sets.js'
import { kitSounds, type SoundSet } from './drums/sounds.js'
import {
  emptyChainProblem,
  exportFormat,
  freeExportBase,
  chainToMidi,
  chainToWav,
  chainToWavInSlices,
  MAX_LOOPS,
  repeatPattern,
  savedText,
  songChain,
  wavLengthProblem,
  type Chain,
} from './export.js'
import { DrumMachine, songText } from './machine.js'
import { FLAGS, LAUNCH } from './flags.js'
import { checkWholeNumber, countInReason, flagProblem } from './options.js'
import { clampTempo } from './sequencer/transport.js'
import {
  defaultSettingsPath,
  kitReason,
  loadStartSamples,
  padKeysFor,
  readSettings,
  sampleFolder,
  startOptions,
  tempoReason,
  viewReason,
  withNewBankSettings,
} from './settings.js'
import { SYNC_APP, type BeatLink } from './sync.js'
import Calibrate from './ui/calibrate.js'
import App from './ui/app.js'
import type { ExportResult } from './ui/controls.js'
import { setTheme, type ThemeSetting } from './ui/theme.js'
import { helpSections } from './ui/help.js'

/* eslint-disable unicorn/no-incorrect-template-string-interpolation -- the help shows literal {file} and {rate} placeholders */
const cli = readFlags(
  () =>
    meow(
      `
  Usage
    $ tdrums                          Play
    $ tdrums export [file]            Write the current pattern to a .wav or .mid file;
                                      with no file named, a .wav in your exportFolder setting
    $ tdrums export [file] --song     Write the song (the chain of patterns) instead

  Options
    --kit, -k        Kit to start with: ${KITS.map((kit) => kit.name).join(', ')}
    --tempo, -t      Tempo in BPM
    --pattern, -p    Pattern to start on, 1-${PATTERN_SLOTS}
    --view           Screen to start on: pads, steps or sounds
    --samples        A folder of your own WAV files (kick.wav, snare.wav, hat.wav, ...)
    --slices         A sample set saved by tSampler, by name, to put on the
                     pads: slice 1 on the kick, 2 on the snare, and so on
    --bank           Where patterns are saved (default: ${defaultBankPath()})
    --output         Sound output to use: pacat, aplay, sox, ffplay, afplay, ..., or none
    --stream         Custom command that plays raw audio from stdin,
                     e.g. "pacat --raw --rate={rate} --channels={channels}"
    --player         Custom command that plays a .wav file, e.g. "mpv {file}"
    --latency        Output latency in seconds, 0-2, to line up recorded hits
    --count-in       Bars of clicks before recording starts, 0-2 (default 1)
    --undo           Recorded hits Backspace can take back, 0-${MAX_UNDO_STEPS} (default ${DEFAULT_UNDO_STEPS})
    --sync           Play in time with tPiano, tDrums, tBand or tBass running
                     with --sync in another terminal
    --calibrate      Measure the output latency first: tap along to a few
                     bars of clicks, and the result is saved as the latency
    --no-fx          Don't send to tFx (sends only while tFx is running)
    --loops          With export: how many times to play the pattern or song,
                     1-${MAX_LOOPS} (default 1)
    --song           With export: write the song instead of the current pattern
    --force          With export: replace the file if it already exists
    --loop-ready     With export: end a .wav exactly on the loop, with the
                     last hits' ring carried over its start, so it loops
                     cleanly (--no-loop-ready turns the setting off)

  Sound
    tDrums mixes its own audio and streams it to a player on your PATH:
    pacat or aplay on Linux, SoX (play) or ffplay anywhere. Without one it
    plays each hit through afplay (macOS), pw-play/paplay (Linux) or
    PowerShell (Windows), with looser timing. Install SoX for the best sound:
    brew install sox, apt install sox, or winget install sox.

  Settings
    Defaults for --output, --stream, --player, --latency, --count-in, --undo,
    --view and --samples can be kept in ${defaultSettingsPath()}
    as JSON, e.g. {"output": "sox", "latency": 0.06, "samples": "~/drums"}.
    Flags typed on the command line win over the file. "length" (8 to 64
    steps) sets how long a new bank's empty pattern is. "exportFolder" sets
    where the 9 key and tdrums export (with no file named) save.

  Playing together
    Start tDrums, tPiano, tBand or tBass with --sync in separate terminals.
    The first one leads and the others follow its beat; play starts on the
    next bar, and a tempo change in any of them reaches all of them.

  Hit and release
    Holding pads for note repeat needs a terminal that reports key releases
    (kitty keyboard protocol): kitty, Ghostty, WezTerm, iTerm2, Alacritty,
    foot, Windows Terminal 1.25+ or VS Code. Elsewhere releases are estimated.

  Colors
    Set NO_COLOR to draw without colors. Hits, the cursor and the chosen
    setting then show in reverse video instead. tDrums asks the terminal
    whether its background is light or dark; "theme" in the settings file
    (auto, dark or light) decides instead.
${helpSections()
  .map(
    ([title, keys]) =>
      `\n  Keys: ${title.toLowerCase()}\n${keys
        .map(([key, what]) => `    ${key.padEnd(17)}${what}`)
        .join('\n')}`
  )
  .join('\n')}
`,
      {
        importMeta: import.meta,
        flags: FLAGS,
        // Leave --loop-ready unset when it isn't typed, so the setting decides.
        booleanDefault: undefined,
      }
    ),
  LAUNCH
)
/* eslint-enable unicorn/no-incorrect-template-string-interpolation -- end of help text */

const fail = (message: string): never => {
  console.error(message)
  process.exit(1)
}

const badFlag =
  checkWholeNumber('pattern', cli.flags.pattern, 1, PATTERN_SLOTS) ??
  checkWholeNumber('loops', cli.flags.loops, 1, MAX_LOOPS) ??
  flagProblem('count-in', cli.flags.countIn, countInReason) ??
  (cli.flags.undo === undefined
    ? undefined
    : undoBudgetProblem(cli.flags.undo)) ??
  latencyProblem(cli.flags.latency) ??
  commandProblem('--stream', cli.flags.stream) ??
  commandProblem('--player', cli.flags.player)
if (badFlag !== undefined) {
  fail(badFlag)
}

// A tempo out of range is brought into it; only one that isn't a number is
// refused.
if (cli.flags.tempo !== undefined && !Number.isFinite(cli.flags.tempo)) {
  fail(`--tempo ${tempoReason(cli.flags.tempo)}`)
}

const settingsFile = defaultSettingsPath()
const { settings, problems: settingsProblems } = readSettings(settingsFile)
const options = startOptions(settings, cli.flags)
// WAV exports that loop cleanly: the flag, or else the setting.
const loopReady = cli.flags.loopReady ?? settings.loopReady ?? false
const chosenPadKeys = padKeysFor(settings.padKeys)
if (chosenPadKeys !== undefined) {
  setPadKeys(chosenPadKeys)
}

const bankFile = path.resolve(cli.flags.bank ?? defaultBankPath())
const loaded = loadBank(bankFile)
if (loaded.refused !== undefined) {
  fail(loaded.refused)
}

let { bank } = loaded
// The settings file says how a new bank starts; flags still win.
if (loaded.isNew) {
  bank = withNewBankSettings(bank, settings)
}

if (cli.flags.kit !== undefined) {
  const kit = findKit(cli.flags.kit)
  if (!kit) {
    fail(`--kit ${kitReason(cli.flags.kit)}`)
  }

  bank = { ...bank, kit: kit!.name }
}

if (cli.flags.tempo !== undefined) {
  bank = { ...bank, tempo: clampTempo(cli.flags.tempo) }
}

if (cli.flags.pattern !== undefined) {
  bank = {
    ...bank,
    current: cli.flags.pattern - 1,
  }
}

/**
The sample set `--slices` names, and its slice files.
*/
const startSet = (name: string): { name: string; files: string[] } => {
  const directory = slicesDirectory()
  // Sets of hits first, as the picker lists them.
  const sets = listSampleSets(directory, { first: 'hits' })
  const found = findSliceSet(name, sets)
  if (found === undefined) {
    if (sets.length === 0) {
      return fail(
        `There's no sample set called "${name}". ${noSetsText(directory).join(' ')}`
      )
    }

    const names = sets.slice(0, 10).map((set) => set.name)
    const more =
      sets.length > names.length
        ? `, and ${sets.length - names.length} more`
        : ''
    return fail(
      `There's no sample set called "${name}". Sets: ${names.join(', ')}${more}`
    )
  }

  try {
    return { name: found.name, files: sliceSetFiles(found.folder) }
  } catch (error) {
    return fail(`Can't load ${found.name}: ${(error as Error).message}`)
  }
}

const slices =
  cli.flags.slices === undefined ? undefined : startSet(cli.flags.slices)

// The user's keys for the shared actions, after padKeys has moved the pads.
const keyProblems = applyKeysSetting(KEYS, settings.keys, {
  own: {
    ...APP_KEYS,
    pads: { keys: PADS.map((pad) => ({ char: pad.key })), label: 'play' },
  },
  app: 'tDrums',
  source: settingsFile,
})
const notices: string[] = [...settingsProblems, ...keyProblems]
if (loaded.problem !== undefined) {
  notices.push(loaded.problem)
}

// --samples, or else the samples setting.
const samplesFrom = sampleFolder(settings.samples, cli.flags.samples)
let samples: SoundSet | undefined
if (samplesFrom !== undefined) {
  const loadedSamples = loadStartSamples(
    samplesFrom,
    findKit(bank.kit) ?? KITS[0]!
  )
  samples = loadedSamples.set
  notices.push(...loadedSamples.notices)
}

/**
The kit (or the sample folder), with each pad's own sample on it. Pads whose sample
can't be loaded keep the kit's sound.
*/
const soundsFor = (current: Bank) =>
  withPadSamples(
    samples ?? kitSounds(findKit(current.kit) ?? KITS[0]!),
    current.pads
  )

const kitFor = (current: Bank): SoundSet => soundsFor(current).set

/**
Write a chain of patterns. `replace` false refuses to write over an
existing file.
*/
const writeExport = (
  file: string,
  current: Bank,
  chain: Chain,
  {
    replace = false,
    sounds,
    name = 'tDrums song',
  }: { replace?: boolean; sounds?: SoundSet; name?: string } = {}
) => {
  // MIDI holds no sounds: they're only made for a WAV.
  const data =
    exportFormat(file) === 'mid'
      ? chainToMidi(current, chain, name)
      : chainToWav(current, sounds ?? kitFor(current), chain, loopReady)
  fs.writeFileSync(file, data, { flag: replace ? 'w' : 'wx' })
}

/**
What an export writes: the song, `--loops` times through, or the current
pattern `--loops` times; with its name for files and messages.
*/
const exportChain = (
  current: Bank,
  song: boolean
): { chain: Chain; name: string; base: string } =>
  song
    ? {
        chain: songChain(current, cli.flags.loops),
        name: 'tDrums song',
        base: 'tdrums-song',
      }
    : {
        chain: repeatPattern(current.current, cli.flags.loops),
        name: `tDrums pattern ${current.current + 1}`,
        base: `tdrums-pattern-${current.current + 1}`,
      }

if (cli.input[0] === 'export') {
  if (cli.flags.song && bank.song.length === 0) {
    fail(
      'The song is empty. Add patterns to it with J in tDrums, then export again.'
    )
  }

  if (slices !== undefined) {
    // On the pads for this export only: the bank isn't saved.
    const result = padsWithSet(bank.pads, slices.files)
    bank = { ...bank, pads: result.pads }
    if (result.problems.length > 0 || result.leftOver > 0) {
      console.error(setLoadedText(slices.name, result))
    }
  }

  const what = exportChain(bank, cli.flags.song)
  // Silence isn't worth a file.
  const silent = emptyChainProblem(bank, what.chain)
  if (silent !== undefined) {
    fail(`${silent}.`)
  }

  // With no file named, the export goes in the exportFolder setting (made if
  // missing), as the 9 key does; a path typed here is taken from the folder
  // you're in.
  const named = cli.input[1]
  const file =
    named === undefined
      ? path.resolve(
          settings.exportFolder ?? process.cwd(),
          `${what.base}-${fileStamp()}.wav`
        )
      : path.resolve(named)
  if (exportFormat(file) === undefined) {
    fail(
      `Can't export to ${path.basename(file)}: tDrums writes .wav or .mid files.`
    )
  }

  if (!cli.flags.force && fs.existsSync(file)) {
    fail(`${file} already exists. Add --force to replace it.`)
  }

  const tooLong =
    exportFormat(file) === 'wav'
      ? wavLengthProblem(bank, what.chain)
      : undefined
  if (tooLong !== undefined) {
    fail(`${tooLong}. Use fewer --loops, or write a .mid file.`)
  }

  // MIDI holds no sounds, so they aren't made, and a sample that can't be
  // loaded doesn't matter.
  const sounds = exportFormat(file) === 'wav' ? soundsFor(bank) : undefined
  if (sounds && sounds.problems.length > 0) {
    console.error(sampleProblemText(sounds.problems))
  }

  try {
    if (named === undefined) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
    }

    writeExport(file, bank, what.chain, {
      replace: cli.flags.force,
      sounds: sounds?.set,
      name: what.name,
    })
  } catch (error) {
    fail(`Couldn't write ${file}: ${(error as Error).message}`)
  }

  console.log(
    cli.flags.song
      ? `Wrote the song (${songText(bank.song)}) to ${file}`
      : `Wrote pattern ${bank.current + 1} to ${file}`
  )
  process.exit(0)
} else if (cli.input.length > 0) {
  fail(`Unknown command "${cli.input[0]}". Run tdrums --help.`)
} else if (cli.flags.song) {
  fail(
    '--song goes with export: tdrums export [file] --song. In tDrums, K plays the song.'
  )
}

const viewProblem = flagProblem('view', cli.flags.view, viewReason)
if (viewProblem !== undefined) {
  fail(viewProblem)
}

// Checked after the flags, so a mistyped flag in a script is named as such
// rather than as a missing terminal.
checkTerminal(LAUNCH)

const initialView = options.view

/**
The latency check (`--calibrate`), before the main screen. Saves what it
measures as the latency setting and returns it, or undefined when it was
skipped or didn't measure.
*/
const calibrate = async (): Promise<number | undefined> => {
  const { output } = await openOutput({
    prefer: options.output,
    streamCommand: options.stream,
    fileCommand: options.player,
    latency: options.latency,
    playerBuffer: options.playerBuffer,
  })
  if (output.kind !== 'stream') {
    output.close()
    notices.push(
      'The latency check needs a streaming player such as SoX; see --help'
    )
    return undefined
  }

  const calibration = new Calibration({
    output,
    save(measured) {
      try {
        updateSettings(settingsFile, { latency: measured })
        return `Saved as the latency in ${settingsFile}`
      } catch (error) {
        return `Couldn't save it to ${settingsFile}: ${(error as Error).message}`
      }
    },
  })
  let latency: number | undefined
  let quit = false
  const screen = render(
    <Calibrate
      calibration={calibration}
      onDone={(measured) => {
        latency = measured
        screen.unmount()
      }}
      onQuit={() => {
        quit = true
        screen.unmount()
      }}
    />,
    { alternateScreen: true, exitOnCtrlC: false }
  )
  await screen.waitUntilExit()
  calibration.stop()
  output.close()
  if (quit) {
    process.exit(0)
  }

  return latency
}

// The light or dark colours: the theme setting, or else the terminal's
// background, asked before Ink takes the terminal.
setTheme(
  await detectTheme({
    setting: (settings.theme as ThemeSetting | undefined) ?? 'auto',
  })
)

if (cli.flags.calibrate) {
  // Ink asks the terminal about key-release support as it starts; raw mode
  // first keeps the answer off the screen.
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true)
  }

  options.latency = (await calibrate()) ?? options.latency
}

/**
Join tPiano, tBand and tBass (`--sync`). Without them, play on its own.
*/
const joinOthers = async (): Promise<BeatLink | undefined> => {
  if (!cli.flags.sync) {
    return undefined
  }

  try {
    return await joinSync({ app: SYNC_APP, tempo: bank.tempo, beatsPerBar: 4 })
  } catch {
    notices.push("Sync: couldn't reach the other apps; playing on its own")
    return undefined
  }
}

const kitLoader = createWorkerKitLoader()
const [{ output, problems }, link] = await Promise.all([
  openOutput({
    prefer: options.output,
    streamCommand: options.stream,
    fileCommand: options.player,
    latency: options.latency,
    playerBuffer: options.playerBuffer,
    fx: cli.flags.fx,
  }),
  joinOthers(),
  // The start kit is made on the worker while the output settles.
  preloadStartKit(kitLoader, bank.kit, {
    samples: samples !== undefined,
    output: options.output,
  }),
])
if (output.kind !== 'stream' && problems.length > 0) {
  notices.push(`Sound: ${problems.join('; ')}`)
}

let latestBank = bank
const saveProblem = (error: Error) =>
  `Couldn't save patterns to ${bankFile}: ${error.message}`
// Replaced once the machine exists, to show the problem on screen until a
// save works.
let showSaveProblem = (_message: string | undefined): void => undefined
// Saves a moment after a change, and on quit.
const saver = bankSaver({
  file: bankFile,
  bank: () => latestBank,
  loaded,
  onError(error) {
    showSaveProblem(saveProblem(error))
  },
  onSave() {
    showSaveProblem(undefined)
  },
})

const machine = new DrumMachine({
  output,
  bank,
  samples,
  samplesFromSettings: samplesFrom?.from === 'settings',
  kitLoader,
  countIn: options.countIn,
  clickVolume: options.clickVolume,
  flashSeconds: settings.flash,
  undoHits: options.undo,
  sync: link,
  onBankChange(next) {
    latestBank = next
    saver.change()
  },
})
if (slices !== undefined) {
  // One undo step, saved with the bank like any pad's sample.
  machine.loadSliceSet(slices.name, slices.files)
}

latestBank = machine.bank
if (machine.sampleNotice !== undefined) {
  notices.push(machine.sampleNotice)
}

// What went wrong as tDrums started stays on the message line until Esc,
// and the help lists it after that.
for (const notice of notices) {
  machine.showProblem(notice)
}

output.onProblem = (message) => {
  machine.showProblem(message, 'sound')
}

output.onPlayerChange = (name, message) => {
  machine.setOutputName(name)
  if (name === undefined) {
    return
  }

  // Sound goes on through another player. A failure comes through
  // onProblem as well.
  machine.resolveProblem('sound')
  machine.showMessage(message)
}

showSaveProblem = (message) => {
  machine.setSaveProblem(message)
}

// Where the export key saves: the exportFolder setting, or the folder tDrums
// started in.
const exportFolder = settings.exportFolder ?? process.cwd()

/**
The export key: the WAV a second of audio at a time, so the screen and the
beat carry on while it's written, then the MIDI.
*/
const onExport = async (): Promise<ExportResult> => {
  const current = machine.bank
  // In song mode, the song.
  const what = exportChain(current, machine.songPlaying)
  // Silence isn't worth a file: say so rather than "Saved".
  const empty = emptyChainProblem(current, what.chain)
  if (empty !== undefined) {
    return empty
  }

  const tooLong = wavLengthProblem(current, what.chain)
  if (tooLong !== undefined) {
    return { problem: `${tooLong}; nothing was saved` }
  }

  // Two presses in the same second get their own files.
  const base = freeExportBase(
    `${what.base}-${fileStamp()}`,
    ['wav', 'mid'],
    (file) => fs.existsSync(path.resolve(exportFolder, file))
  )
  try {
    const wav = await chainToWavInSlices(
      current,
      machine.soundSet,
      what.chain,
      { loopReady, tuned: machine.tunedSounds }
    )
    // The exportFolder setting may name a folder that isn't there yet.
    await fs.promises.mkdir(exportFolder, { recursive: true })
    await fs.promises.writeFile(
      path.resolve(exportFolder, `${base}.wav`),
      wav,
      {
        flag: 'wx',
      }
    )
    writeExport(
      path.resolve(exportFolder, `${base}.mid`),
      current,
      what.chain,
      {
        name: what.name,
      }
    )
    return savedText(
      path.resolve(exportFolder, `${base}.wav`),
      process.stdout.columns
    )
  } catch (error) {
    return { problem: `Export failed: ${(error as Error).message}` }
  }
}

// Ink asks the terminal about key-release support as soon as it starts, before
// its input hook switches the terminal to raw mode. Switching early keeps the
// terminal's answer from being echoed onto the screen.
if (process.stdin.isTTY) {
  process.stdin.setRawMode(true)
}

const app = render(
  <App
    machine={machine}
    outputName={output.name}
    outputKind={output.kind}
    initialView={initialView}
    fx={output instanceof StreamOutput ? output.send : undefined}
    sampleFolder={process.cwd()}
    onExport={onExport}
  />,
  {
    alternateScreen: true,
    kittyKeyboard: KITTY_KEYBOARD,
    // Rewrite only the lines that changed: while playing, most of the screen
    // stays as it was from one step to the next.
    incrementalRendering: true,
    // Fewer frames for a slow terminal or link, when the maxFps setting says.
    ...(settings.maxFps !== undefined && { maxFps: settings.maxFps }),
  }
)

if (!samples) {
  // Make the other kits ready in the background so switching is instant.
  kitLoader.warm(KITS)
}

const shutDown = (): boolean => {
  kitLoader.close()
  // Problems still standing, as from start-up, are said again once the
  // screen is gone, so they can be read and fixed. The save is said below.
  const standing = machine.messages.problems
    .filter((problem) => problem.id !== 'save')
    .map((problem) => problem.text)
  machine.dispose()
  output.close()
  saver.close()
  const { problem } = saver
  try {
    for (const line of standing) {
      console.error(line)
    }

    if (problem !== undefined) {
      console.error(saveProblem(problem))
    }
  } catch {
    // The terminal may already be gone.
  }

  return problem === undefined
}

// However tDrums ends (a quit, a closed window, a kill, Ctrl+C sent from
// outside, or an error drawing the screen), Ink puts the terminal back and
// the patterns are saved before the process exits.
await runUntilExit(app, shutDown)
