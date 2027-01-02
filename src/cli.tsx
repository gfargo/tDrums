#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { claimCopy, copyFile } from '@gfargo/tsoundkit/copies'
import {
  actionKeyLabel,
  applyKeysSetting,
  type SharedAction,
} from '@gfargo/tsoundkit/keymap'
import { runUntilExit } from '@gfargo/tsoundkit/terminal'
import { createAudioWorker } from '@gfargo/tsoundkit/worker'
import {
  exportTarget,
  newExport,
  savedText,
  type ExportTarget,
} from '@gfargo/tsoundkit/export-file'
import { commandProblem } from '@gfargo/tsoundkit/players'
import {
  exportProgressText,
  exportWav,
  wavLengthProblem,
  nothingSavedText,
} from '@gfargo/tsoundkit/wav-export'
import {
  DEFAULT_UNDO_STEPS,
  MAX_UNDO_STEPS,
  undoBudgetProblem,
} from '@gfargo/tsoundkit/undo'
import { listSampleSets, noSetsText } from '@gfargo/tsoundkit/sample-sets'
import { latencyProblem } from '@gfargo/tsoundkit/settings'
import { slicesDirectory } from '@gfargo/tsoundkit/slices'
import {
  boundKeysHelp,
  keyReleaseHelpText,
  keysHelpText,
  settingsHelpText,
  soundHelpText,
  syncHelpText,
  syncPartnersText,
} from '@gfargo/tsoundkit/help-text'
import { followJam } from '@gfargo/tsoundkit/jam'
import { joinSync, syncMessages } from '@gfargo/tsoundkit/sync'
import { checkTerminal, readFlags } from '@gfargo/tsoundkit/cli'
import meow from 'meow'
import React from 'react'
import { midiReason, openMidiInput } from '@gfargo/tsoundkit/midi-input'
import { applyTheme } from '@gfargo/tsoundkit/theme'
import { remindOfUpdate } from '@gfargo/tsoundkit/updates'
import { calibrateLatency, calibrationNotes } from '@gfargo/tsoundkit/calibrate'
import { renderApp } from '@gfargo/tsoundkit/start'
import { fileReason } from '@gfargo/tsoundkit/text'
import { openOutput, StreamOutput } from './audio/output.js'
import { calibrationClock, calibrationWording } from './calibrate.js'
import {
  bankSaver,
  defaultBankPath,
  loadBank,
  PATTERN_SLOTS,
  type Bank,
} from './bank.js'
import { createWorkerKitLoader, preloadStartKit } from './drums/kit-loader.js'
import { findKit, KITS } from './drums/kits.js'
import { controllerShow } from './lights.js'
import { PADS, setPadKeys } from './drums/pads.js'
import { APP_KEYS, KEYS } from './ui/keys.js'
import { sampleProblemText, withPadSamples } from './drums/pad-samples.js'
import {
  findSliceSet,
  padsWithSet,
  setLoadedText,
  sliceSetFiles,
} from './drums/slice-sets.js'
import { CHANNELS } from './audio/mixer.js'
import { SYNTH_RATE } from './drums/synth.js'
import { kitSounds, type SoundSet } from './drums/sounds.js'
import {
  emptyChainProblem,
  exportFormat,
  chainToMidi,
  chainToWav,
  chainSeconds,
  MAX_LOOPS,
  repeatPattern,
  songChain,
  renderSlices,
  type Chain,
} from './export.js'
import { DrumMachine, songText } from './machine.js'
import { FLAGS, LAUNCH } from './flags.js'
import {
  checkWholeNumber,
  countInReason,
  flagProblem,
  midiPartsProblem,
} from './options.js'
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
import App from './ui/app.js'
import type { ExportResult } from './ui/controls.js'
import { helpSections } from './ui/help.js'

/* eslint-disable unicorn/no-incorrect-template-string-interpolation -- the help shows literal {file} and {rate} placeholders */
/**
The first key of a shared action, as the keys setting left it, for the help.
*/
const firstKey = (action: SharedAction): string =>
  actionKeyLabel(KEYS, action, { first: true })

/**
The --help text. Built only for --help, once the keys setting is applied,
so it lists the keys as the user bound them.
*/
const helpText = (): string =>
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
    --undo           Recorded hits ${firstKey('takeBackNote')} can take back, 0-${MAX_UNDO_STEPS} (default ${DEFAULT_UNDO_STEPS})
    --sync           Play in time with ${syncPartnersText('tDrums')} running
                     with --sync in another terminal
    --midi           MIDI pads or keyboards to play from: auto (default:
                     every one plugged in, now or later), off, or part of a
                     device's name, such as mpd. Add :pads or :keys for
                     only that part of it: auto:pads, launchkey:pads. In a jam
                     (--sync) the pads always play, and the keys only while
                     it's the app picked with the device or track buttons, as
                     auto:pads+active+active-knobs does; auto:all plays them
                     always too
    --calibrate      Measure the output latency first: tap along to a few
                     bars of clicks, and Enter saves it as the latency
                     (Esc skips)
    --no-fx          Don't send to tFx (sends only while tFx is running)
    --loops          With export: how many times to play the pattern or song,
                     1-${MAX_LOOPS} (default 1)
    --song           With export: write the song instead of the current pattern
    --force          With export: replace the file if it already exists
    --loop-ready     With export: end a .wav exactly on the loop, with the
                     last hits' ring carried over its start, so it loops
                     cleanly (--no-loop-ready turns the setting off)

${soundHelpText('tDrums', {
  verb: 'mixes',
  files: { each: 'hit', after: ', with looser timing' },
})}

${settingsHelpText({
  boundKeys: true,
  file: defaultSettingsPath(),
  flags: [
    'output',
    'stream',
    'player',
    'latency',
    'count-in',
    'undo',
    'view',
    'samples',
  ],
  example: '{"output": "sox", "latency": 0.06, "samples": "~/drums"}',
  more: `"length" (8 to 64 steps) sets how long a new bank's empty pattern is. "exportFolder" sets where the ${firstKey('exportMidi')} key and tdrums export (with no file named) save.`,
})}

${syncHelpText('tDrums')}

  MIDI pads and keyboards
    Plug one in and play: each General MIDI drum note plays its pad, on any
    channel, as hard as you hit it. 36 is the kick, 38 the snare, 39 the
    clap, 37 the rim, 42 and 46 the hats, 45, 47 and 50 the toms, 49 the
    crash, 51 the ride and 56 the cowbell. "midi" in the settings file
    keeps the choice --midi makes.

${keyReleaseHelpText('Hit and release', 'Holding pads for note repeat needs')}

  Colors
    Set NO_COLOR to draw without colors. Hits, the cursor and the chosen
    setting then show in reverse video instead. tDrums asks the terminal
    whether its background is light or dark; "theme" in the settings file
    (auto, dark or light) decides instead.
${keysHelpText(helpSections())}
`

const cli = readFlags(
  (_argv, help = '') =>
    meow(help, {
      importMeta: import.meta,
      flags: FLAGS,
      // Leave --loop-ready unset when it isn't typed, so the setting decides.
      booleanDefault: undefined,
    }),
  {
    ...LAUNCH,
    help: boundKeysHelp(
      KEYS,
      {
        file: defaultSettingsPath(),
        own: {
          ...APP_KEYS,
          pads: { keys: PADS.map((pad) => ({ char: pad.key })), label: 'play' },
        },
        app: 'tDrums',
      },
      helpText
    ),
  }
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
  flagProblem('midi', cli.flags.midi, midiReason) ??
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

// A second tDrums goes by a name of its own, and keeps its own patterns. An
// export reads the first's, or those in --bank.
if (cli.input.length === 0) {
  await claimCopy(SYNC_APP)
}

const bankFile = path.resolve(
  cli.flags.bank ?? copyFile(SYNC_APP, defaultBankPath())
)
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
    return fail(`Can't load ${found.name}: ${fileReason(error)}`)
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
// The broken-file problem leads with a short form for narrow windows.
const shorts = new Map<string, string>()
if (loaded.problem !== undefined) {
  notices.push(loaded.problem)
  if (loaded.short !== undefined) {
    shorts.set(loaded.problem, loaded.short)
  }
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
  const target = exportTarget({
    named: cli.input[1],
    force: cli.flags.force,
    folder: settings.exportFolder,
    name: what.base,
  })
  if ('problem' in target) {
    fail(target.problem)
  }

  const { file, named, replace } = target as ExportTarget
  if (exportFormat(file) === undefined) {
    fail(
      `Can't export to ${path.basename(file)}: tDrums writes .wav or .mid files.`
    )
  }

  const tooLong =
    exportFormat(file) === 'wav'
      ? wavLengthProblem(chainSeconds(bank, what.chain))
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
    if (!named) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
    }

    writeExport(file, bank, what.chain, {
      replace,
      sounds: sounds?.set,
      name: what.name,
    })
  } catch (error) {
    fail(`Couldn't write ${file}: ${fileReason(error)}`)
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

// The light or dark colours: the theme setting, or else the terminal's
// background, asked before Ink takes the terminal.
await applyTheme(settings.theme)

if (cli.flags.calibrate) {
  const outcome = await calibrateLatency({
    ...calibrationWording,
    file: settingsFile,
    async open() {
      const { output } = await openOutput({
        prefer: options.output,
        streamCommand: options.stream,
        fileCommand: options.player,
        latency: options.latency,
        playerBuffer: options.playerBuffer,
      })
      return {
        clock: output.kind === 'stream' ? calibrationClock(output) : undefined,
        close() {
          output.close()
        },
      }
    },
  })
  if (outcome.quit) {
    process.exit(0)
  }

  options.latency = outcome.latency ?? options.latency
  notices.push(...calibrationNotes(outcome, 'tDrums'))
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
    notices.push(syncMessages.unreachable('tDrums'))
    return undefined
  }
}

const kitLoader = createWorkerKitLoader()
// Pad samples and sets are read on a thread of their own, started now so
// the first , or . doesn't wait for it. runUntilExit stops it on the way out.
const audioWorker = createAudioWorker()
audioWorker.warm()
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
  `Couldn't save patterns to ${bankFile}: ${fileReason(error)}`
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
  machine.showProblem(notice, undefined, shorts.get(notice))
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

  const tooLong = wavLengthProblem(chainSeconds(current, what.chain))
  if (tooLong !== undefined) {
    return { problem: `${tooLong}; nothing was saved` }
  }

  // The file being written, for the message if it can't be.
  let writing: string | undefined
  try {
    // The exportFolder setting, or the folder tDrums started in; two presses
    // in the same second get their own files.
    const target = await newExport({
      folder: settings.exportFolder,
      name: what.base,
    })
    const wavFile = target.file('.wav')
    writing = wavFile
    await exportWav(
      wavFile,
      renderSlices(current, machine.soundSet, what.chain, {
        loopReady,
        tuned: machine.tunedSounds,
      }),
      {
        sampleRate: SYNTH_RATE,
        channels: CHANNELS,
        seconds: chainSeconds(current, what.chain),
        // A file made since the name was picked is never written over.
        replace: false,
        onProgress(fraction) {
          machine.showMessage(
            exportProgressText(path.basename(wavFile), fraction),
            { lasting: true }
          )
        },
      }
    )
    writing = target.file('.mid')
    writeExport(writing, current, what.chain, { name: what.name })
    return savedText(target)
  } catch (error) {
    return { problem: nothingSavedText(error, { file: writing }) }
  }
}

// MIDI pads and keyboards play it, those plugged in later too. Without MIDI
// on the machine it plays on, and says so only when a device was asked for.
const { input: midi, problem: midiProblem } = await openMidiInput({
  want: options.midi,
})
if (midiProblem !== undefined) {
  machine.showProblem(midiProblem, 'midi')
}

const partsProblem = midi && midiPartsProblem(midi.listensTo)
if (partsProblem !== undefined) {
  machine.showProblem(partsProblem)
}

// A controller's buttons work the pattern, and in a jam pick the app it plays.
const leaveJam = followJam({
  app: SYNC_APP,
  input: midi,
  link: link?.jam,
  button(button) {
    machine.pressButton(button)
  },
  playing: () => machine.getState().playing,
  held: {
    undo() {
      machine.clearPattern()
    },
    loop() {
      machine.doubleLength()
    },
    nextTrack() {
      machine.copyToNext()
    },
  },
  stop() {
    machine.stop()
  },
  changed({ active, app }) {
    machine.setPlayingOn(app, active)
  },
  level(text) {
    machine.showMessage(text)
  },
  levelKnobs: true,
  // They play along with another app's keys.
  keepsPads: true,
})

// Its screen says what the app is doing, and its pads which drums they play.
const showOnController = () => {
  midi?.show(controllerShow(machine.getState()))
}

showOnController()
machine.subscribe(showOnController)

const app = renderApp(
  <App
    machine={machine}
    outputName={output.name}
    outputKind={output.kind}
    output={output}
    initialView={initialView}
    fx={output instanceof StreamOutput ? output.send : undefined}
    midi={midi}
    sampleFolder={process.cwd()}
    worker={audioWorker}
    onExport={onExport}
  />,
  {
    // Fewer frames for a slow terminal or link, when the maxFps setting says.
    ...(settings.maxFps !== undefined && { maxFps: settings.maxFps }),
  }
)

if (!samples) {
  // Make the other kits ready in the background so switching is instant.
  kitLoader.warm(KITS)
}

const shutDown = (): boolean => {
  // An open device keeps the process alive.
  leaveJam()
  midi?.close()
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

// Looked up in the background, once a day, and quiet when there's nothing new.
void remindOfUpdate({
  app: 'tDrums',
  from: import.meta.url,
  say(text) {
    machine.messages.notice(text)
  },
})

// However tDrums ends (Ctrl+C, a closed window, a kill, SIGINT sent from
// outside, or an error drawing the screen), Ink puts the terminal back and
// the patterns are saved before the process exits.
await runUntilExit(app, shutDown)
