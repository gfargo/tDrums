import { spawn, type ChildProcess } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import {
  filePlayers,
  isOnPath,
  parseFilePlayer,
  parseStreamPlayer,
  streamPlayers,
  unavailablePlayer,
  type FilePlayer,
  type StreamPlayer,
} from '@gfargo/tsoundkit/players'
import {
  AudioStream,
  openStream,
  realClock,
  realTimers,
  type AudioStreamOptions,
  type Clock,
  type Renderer,
  type Timers,
} from '@gfargo/tsoundkit/stream'
import { FxSend, type FxSendOptions } from '@gfargo/tsoundkit/fx-link'
import { encodeWav } from '@gfargo/tsoundkit/wav'
import { CHANNELS, Mixer, type PlayOptions } from './mixer.js'

export const SAMPLE_RATE = 44_100

/**
Seconds of audio the stream keeps mixed ahead of its clock. A sound played
by hand waits this long; one scheduled further ahead doesn't.
*/
export const LEAD = 0.04

/**
Where sounds go. Times are in seconds on the output's own clock (`now()`),
so a sequencer can schedule hits slightly ahead and have them land exactly.
*/
export type AudioOutput = {
  readonly kind: 'stream' | 'file' | 'silent'
  readonly name: string
  /**
  Estimated seconds between scheduling a sound for `now()` and hearing it.
  */
  readonly latency: number
  /**
  Seconds from the time a sound is scheduled for to hearing it, for a sound
  scheduled far enough ahead. Less than `latency` by the stream's lead, which
  only a sound asked for now waits.
  */
  readonly heardDelay: number
  /**
  Seconds a sound spends inside tDrums (the limiter) before the player gets
  it. Part of any delay measured by tapping along.
  */
  readonly mixDelay: number
  /**
  When a sound asked for at `time` is heard, on the output's clock.
  */
  heardAt(time: number): number
  /**
  Called if the output stops working after it started.
  */
  onProblem?: (message: string) => void
  /**
  Called when sound moves to another player mid-session (`name`), or stops
  for good (`undefined`), with a line to show.
  */
  onPlayerChange?: (name: string | undefined, message: string) => void
  now(): number
  load(id: string, sound: Float32Array): void
  play(id: string, time: number, options?: PlayOptions): void
  choke(group: string, time: number): void
  /**
  Forget sounds asked for ahead that haven't started yet, as when playback
  stops. What's already sounding rings on.
  */
  cancelScheduled(): void
  stopAll(): void
  close(): void
}

/**
Mixes every sound in-process and streams the result to one long-running
player through tSoundKit's `AudioStream`, which keeps the mix a few
milliseconds ahead of the player, limits it and moves it to another player
if this one stops. Hits are placed on exact frames, so a pattern stays in
time however busy the app is.
*/
export class StreamOutput implements AudioOutput {
  onProblem?: (message: string) => void
  onPlayerChange?: (name: string | undefined, message: string) => void
  private readonly sounds = new Map<string, Float32Array>()

  /**
  `stream` must play `mixer`.
  */
  constructor(
    readonly mixer: Mixer,
    readonly stream: AudioStream,
    /**
    The stream's lead, in seconds.
    */
    readonly lead: number = LEAD,
    /**
    The send to tFx the stream plays through, closed with the stream, and
    the clicks' own mixer, added after it so tFx never hears them.
    */
    private readonly fx?: FxRendering,
    /**
    `silent` for a stream with no player: it keeps time and still feeds tFx.
    */
    readonly kind: 'stream' | 'silent' = 'stream'
  ) {}

  get name(): string {
    return this.stream.name
  }

  /**
  The send to tFx, while tDrums sends to it.
  */
  get send(): FxSend | undefined {
    return this.fx?.send
  }

  get latency(): number {
    return this.stream.latency
  }

  /**
  The limiter and the player's own delay. A frame scheduled ahead is mixed
  at its time, so it doesn't wait the lead that `latency` counts.
  */
  get heardDelay(): number {
    return this.stream.latency - this.lead
  }

  get mixDelay(): number {
    return this.stream.renderDelay / this.stream.sampleRate
  }

  /**
  Anything asked for sooner than the lead plays one lead from now, as
  `play` does.
  */
  heardAt(time: number): number {
    return Math.max(time, this.now() + this.lead) + this.heardDelay
  }

  /**
  How many frames the stream's limiter holds audio back to see peaks
  coming: every sound reaches the player this much after its frame is mixed.
  */
  get limiterDelay(): number {
    return this.stream.renderDelay
  }

  get closed(): boolean {
    return this.stream.isClosed
  }

  now(): number {
    return this.stream.now()
  }

  load(id: string, sound: Float32Array): void {
    this.sounds.set(id, sound)
  }

  /**
  A pad hit now, or anything else asked for sooner than the stream's lead,
  sounds one lead from now, so finger drumming stays even.
  */
  play(id: string, time: number, options?: PlayOptions): void {
    const sound = this.sounds.get(id)
    if (!sound) {
      return
    }

    // The metronome and count-in clicks are for the player only.
    const mixer = this.fx && isClick(id) ? this.fx.clicks : this.mixer
    mixer.play(sound, this.stream.frameAt(time), options)
  }

  choke(group: string, time: number): void {
    this.mixer.choke(group, this.stream.frameAt(time))
  }

  /**
  Only sounds not yet mixed: those mixed into the stream's lead still play.
  */
  cancelScheduled(): void {
    this.mixer.cancelScheduled()
    this.fx?.clicks.cancelScheduled()
  }

  stopAll(): void {
    this.mixer.stopAll()
    this.fx?.clicks.stopAll()
  }

  /**
  Stop streaming. Whatever still rings fades out over a few milliseconds,
  so quitting doesn't click.
  */
  close(): void {
    this.stream.close()
    this.fx?.send.close()
  }

  /**
  What the player switcher reports: sound moved to `name`, or stopped for
  good.
  */
  playerChanged(name: string | undefined, message: string): void {
    this.onPlayerChange?.(name, message)
    if (name === undefined) {
      this.onProblem?.(message)
    }
  }
}

/**
The sound ids of the metronome and count-in clicks.
*/
const isClick = (id: string): boolean => id.startsWith('click-')

/**
The mix with clicks added after the send to tFx: tFx hears the drums, and
the player hears the drums and the clicks, in step.
*/
class WithClicks implements Renderer {
  constructor(
    private readonly main: Renderer,
    private readonly clicks: Mixer
  ) {}

  get frame(): number {
    return this.main.frame
  }

  get latency(): number | undefined {
    return this.main.latency
  }

  render(frames: number): Float32Array {
    // The send has taken its copy of the drums by now.
    const audio = this.main.render(frames)
    const clicks = this.clicks.render(frames)
    for (const [index, value] of clicks.entries()) {
      audio[index]! += value
    }

    return audio
  }
}

/**
The send to tFx around the mixer, the clicks' mixer, and what the stream
plays: both together.
*/
export type FxRendering = {
  readonly send: FxSend
  readonly clicks: Mixer
  readonly renderer: Renderer
}

/**
Send `mixer` to tFx, with the clicks kept out of it. `sink` is for tests.
*/
export const fxRendering = (
  mixer: Mixer,
  sink?: FxSendOptions['sink']
): FxRendering => {
  const send = new FxSend(mixer, {
    app: 'tdrums',
    sampleRate: mixer.sampleRate,
    channels: CHANNELS,
    ...(sink !== undefined && { sink }),
  })
  const clicks = new Mixer(mixer.sampleRate)
  return { send, clicks, renderer: new WithClicks(send, clicks) }
}

export type StreamOutputOptions = Omit<
  AudioStreamOptions,
  'renderer' | 'sampleRate' | 'channels'
> & {
  sampleRate?: number
  /**
  Send to tFx through this sink (for tests).
  */
  fxSink?: FxSendOptions['sink']
}

/**
A stream output with a mixer of its own, writing to `sink` (or nowhere,
until a player is given to its stream).
*/
export const createStreamOutput = (
  options: StreamOutputOptions
): StreamOutput => {
  const { sampleRate = SAMPLE_RATE, fxSink, ...streamOptions } = options
  const mixer = new Mixer(sampleRate)
  const fx = fxSink === undefined ? undefined : fxRendering(mixer, fxSink)
  const lead = streamOptions.lead ?? LEAD
  const stream = new AudioStream({
    ...streamOptions,
    lead,
    renderer: fx?.renderer ?? mixer,
    sampleRate,
    channels: CHANNELS,
  })
  if (fx) {
    fx.send.heardFrame = () => stream.heardFrame()
  }

  return new StreamOutput(mixer, stream, lead, fx)
}

const VELOCITY_LAYERS = [0.35, 0.6, 0.8, 1] as const

export type FileOutputOptions = {
  player: FilePlayer
  directory?: string
  clock?: Clock
  timers?: Timers
  maxProcesses?: number
  spawnProcess?: typeof spawn
}

const TEMP_PREFIX = 'tdrums-'
const TEMP_WAV = /^[\w\-]+-[\da-f]{10}-\d+\.wav$/v

const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: it's running, as someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
Remove the WAV folders that earlier runs left behind when they crashed.
Only touches folders named like tDrums' own, whose process is gone, and
that hold nothing but tDrums' WAV files.
*/
export const removeStaleWavFolders = (
  root: string = os.tmpdir(),
  running: (pid: number) => boolean = isRunning
): string[] => {
  const removed: string[] = []
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return removed
  }

  for (const entry of entries) {
    const match = /^tdrums-(?<pid>[\da-z]+)$/v.exec(entry.name)
    if (!match || !entry.isDirectory()) {
      continue
    }

    const pid = Number.parseInt(match.groups!['pid']!, 36)
    if (pid === process.pid || running(pid)) {
      continue
    }

    const directory = path.join(root, entry.name)
    try {
      const files = fs.readdirSync(directory)
      if (files.some((file) => !TEMP_WAV.test(file))) {
        continue
      }

      fs.rmSync(directory, { recursive: true, force: true })
      removed.push(directory)
    } catch {
      // Someone else's, or gone already.
    }
  }

  return removed
}

/**
Plays each hit by starting a player process on a WAV file. Each sound is
written at a few levels, since most file players can't set a volume.
*/
export class FileOutput implements AudioOutput {
  readonly kind = 'file'
  readonly name: string
  readonly latency = 0.06
  /**
  A player starts when its sound is due, so nothing is mixed ahead.
  */
  readonly heardDelay = 0.06
  readonly mixDelay = 0
  private readonly files = new Map<string, string[]>()
  private readonly running = new Set<{ child: ChildProcess; group?: string }>()
  private readonly pending = new Set<unknown>()
  private readonly directory: string
  private readonly clock: Clock
  private readonly timers: Timers
  private readonly startedAt: number
  private readonly maxProcesses: number
  private readonly spawnProcess: typeof spawn

  constructor(
    private readonly player: FilePlayer,
    options: Omit<FileOutputOptions, 'player'> = {}
  ) {
    this.name = player.name
    if (options.directory === undefined) {
      removeStaleWavFolders()
    }

    this.directory =
      options.directory ??
      path.join(os.tmpdir(), `${TEMP_PREFIX}${process.pid.toString(36)}`)
    this.clock = options.clock ?? realClock
    this.timers = options.timers ?? realTimers
    this.maxProcesses = options.maxProcesses ?? 24
    this.spawnProcess = options.spawnProcess ?? spawn
    this.startedAt = this.clock()
    fs.mkdirSync(this.directory, { recursive: true })
  }

  now(): number {
    return this.clock() - this.startedAt
  }

  heardAt(time: number): number {
    return Math.max(time, this.now()) + this.latency
  }

  load(id: string, sound: Float32Array): void {
    const hash = crypto
      .createHash('sha1')
      .update(new Uint8Array(sound.buffer, sound.byteOffset, sound.byteLength))
      .digest('hex')
      .slice(0, 10)
    const safeId = id.replaceAll(/[^\w\-]/gv, '_')
    const layers = VELOCITY_LAYERS.map((gain, layer) => {
      const file = path.join(this.directory, `${safeId}-${hash}-${layer}.wav`)
      if (!fs.existsSync(file)) {
        const scaled = sound.map((value) => value * gain)
        fs.writeFileSync(file, encodeWav(scaled, SAMPLE_RATE))
      }

      return file
    })
    this.files.set(id, layers)
  }

  play(id: string, time: number, options: PlayOptions = {}): void {
    const layers = this.files.get(id)
    if (!layers) {
      return
    }

    const gain = options.gain ?? 1
    let layer = 0
    for (const [index, level] of VELOCITY_LAYERS.entries()) {
      if (Math.abs(level - gain) < Math.abs(VELOCITY_LAYERS[layer]! - gain)) {
        layer = index
      }
    }

    const start = () => {
      if (options.chokeGroup !== undefined) {
        this.chokeNow(options.chokeGroup)
      }

      this.start(layers[layer]!, options.chokeGroup)
    }

    const delay = (time - this.now()) * 1000
    if (delay <= 2) {
      start()
      return
    }

    const handle = this.timers.set(() => {
      this.pending.delete(handle)
      start()
    }, delay)
    this.pending.add(handle)
  }

  choke(group: string, time: number): void {
    const delay = (time - this.now()) * 1000
    if (delay <= 2) {
      this.chokeNow(group)
      return
    }

    const handle = this.timers.set(() => {
      this.pending.delete(handle)
      this.chokeNow(group)
    }, delay)
    this.pending.add(handle)
  }

  cancelScheduled(): void {
    for (const handle of this.pending) {
      this.timers.clear(handle)
    }

    this.pending.clear()
  }

  stopAll(): void {
    this.cancelScheduled()
    for (const entry of this.running) {
      entry.child.kill()
    }

    this.running.clear()
  }

  close(): void {
    this.stopAll()
    fs.rmSync(this.directory, { recursive: true, force: true })
  }

  private chokeNow(group: string): void {
    for (const entry of this.running) {
      if (entry.group !== group) {
        continue
      }

      entry.child.kill()
      this.running.delete(entry)
    }
  }

  private start(file: string, group: string | undefined): void {
    if (this.running.size >= this.maxProcesses) {
      const oldest = this.running.values().next().value
      if (oldest) {
        oldest.child.kill()
        this.running.delete(oldest)
      }
    }

    let child: ChildProcess
    try {
      child = this.spawnProcess(this.player.command, this.player.args(file), {
        stdio: 'ignore',
        windowsHide: true,
      })
    } catch {
      return
    }

    const entry = { child, group }
    this.running.add(entry)
    child.once('error', () => {
      this.running.delete(entry)
    })
    child.once('exit', () => {
      this.running.delete(entry)
    })
  }
}

/**
No sound, but a working clock, so patterns still run and draw. With tFx on,
see `silentFxOutput`, which also sends the sound to tFx.
*/
export class SilentOutput implements AudioOutput {
  readonly kind = 'silent'
  readonly name = 'off'
  readonly latency = 0
  readonly heardDelay = 0
  readonly mixDelay = 0
  private readonly startedAt: number

  constructor(private readonly clock: Clock = realClock) {
    this.startedAt = clock()
  }

  now(): number {
    return this.clock() - this.startedAt
  }

  heardAt(time: number): number {
    return Math.max(time, this.now())
  }

  load(): void {
    // Nothing to load.
  }

  play(): void {
    // Silent.
  }

  choke(): void {
    // Silent.
  }

  cancelScheduled(): void {
    // Nothing is scheduled.
  }

  stopAll(): void {
    // Silent.
  }

  close(): void {
    // Nothing to close.
  }
}

/**
`--output none` with tFx on: no player, but the mixer still runs on the
stream's clock (an `AudioStream` with no sink) and the FxSend hands tFx the
sound, so tFx hears it while nothing comes out here.
*/
export const silentFxOutput = (): StreamOutput => {
  const mixer = new Mixer(SAMPLE_RATE)
  const fx = fxRendering(mixer)
  const stream = new AudioStream({
    name: 'off',
    renderer: fx.renderer,
    sampleRate: SAMPLE_RATE,
    channels: CHANNELS,
    lead: LEAD,
    sinkLatency: 0,
    sink: undefined,
  })
  fx.send.heardFrame = () => stream.heardFrame()
  return new StreamOutput(mixer, stream, LEAD, fx, 'silent')
}

export type OpenOutputOptions = {
  /**
  The playerBuffer setting, passed to streamPlayers as bufferScale.
  */
  playerBuffer?: number
  /**
  Which output to use: a player name such as "pacat" or "afplay", or "none".
  */
  prefer?: string
  /**
  A custom stream command (raw s16le audio on stdin).
  */
  streamCommand?: string
  /**
  A custom file player command.
  */
  fileCommand?: string
  /**
  Override the estimated output latency, in seconds.
  */
  latency?: number
  /**
  Also send the sound to tFx while it's running (the live output only).
  */
  fx?: boolean
  platform?: NodeJS.Platform
}

export type OpenedOutput = {
  output: AudioOutput
  /**
  Why better outputs were skipped, if any were tried and failed.
  */
  problems: string[]
}

/**
Whether a player's command is installed here. Every check in `openOutput`
goes through this one.
*/
const installed = (player: { command: string }): boolean =>
  isOnPath(player.command)

/**
Find the best way to make sound on this machine: a stream player if one is
installed and starts, then a file player, then silence.
*/
export const openOutput = async (
  options: OpenOutputOptions = {}
): Promise<OpenedOutput> => {
  const problems: string[] = []
  const { prefer, platform } = options
  if (prefer === 'none' || prefer === 'off') {
    return {
      output: options.fx === true ? silentFxOutput() : new SilentOutput(),
      problems,
    }
  }

  const streamCandidates: StreamPlayer[] = []
  const custom =
    options.streamCommand === undefined
      ? undefined
      : parseStreamPlayer(options.streamCommand)
  if (custom) {
    streamCandidates.push(custom)
  } else if (options.fileCommand === undefined) {
    streamCandidates.push(
      ...streamPlayers(platform, 'tDrums', {
        bufferScale: options.playerBuffer,
      }).filter((player) => prefer === undefined || player.name === prefer)
    )
  }

  const opened = await openStreamOutput(
    streamCandidates,
    options.latency,
    options.fx === true
  )
  if (custom && opened.unavailable.length > 0) {
    problems.push(`Couldn't find ${custom.command}`)
  }

  problems.push(...opened.problems)
  if (opened.output) {
    return { output: opened.output, problems }
  }

  const fileCandidates: FilePlayer[] = []
  const customFile =
    options.fileCommand === undefined
      ? undefined
      : parseFilePlayer(options.fileCommand)
  if (customFile) {
    fileCandidates.push(customFile)
  } else if (options.streamCommand === undefined) {
    fileCandidates.push(
      ...filePlayers(platform).filter(
        (player) => prefer === undefined || player.name === prefer
      )
    )
  }

  const filePlayer = fileCandidates.find((player) => installed(player))
  if (customFile && !filePlayer) {
    problems.push(`Couldn't find ${customFile.command}`)
  }

  if (filePlayer) {
    return { output: new FileOutput(filePlayer), problems }
  }

  const unavailable =
    prefer === undefined
      ? undefined
      : unavailablePlayer(prefer, {
          appName: 'tDrums',
          players: [
            ...streamPlayers(platform, 'tDrums', {
              bufferScale: options.playerBuffer,
            }),
            ...filePlayers(platform),
          ],
          available: installed,
          platform,
        })
  if (unavailable !== undefined) {
    problems.push(unavailable)
  }

  return { output: new SilentOutput(), problems }
}

/**
Start the first of `players` that is installed and starts, and keep sound
going through the others if it stops later.
*/
const openStreamOutput = async (
  players: readonly StreamPlayer[],
  latency: number | undefined,
  fx: boolean
): Promise<{
  output: StreamOutput | undefined
  /**
  Why players that were tried didn't start.
  */
  problems: string[]
  /**
  Players left out because they aren't installed.
  */
  unavailable: string[]
}> => {
  if (players.length === 0) {
    return { output: undefined, problems: [], unavailable: [] }
  }

  const mixer = new Mixer(SAMPLE_RATE)
  // Hands tFx a copy of the sound while it's running; the sound itself comes
  // out untouched.
  const sending = fx ? fxRendering(mixer) : undefined
  // Switches only happen once the stream is playing, by when the output
  // exists to hear of them.
  let playerChanged: StreamOutput['playerChanged'] = () => undefined
  const opened = await openStream({
    appName: 'tDrums',
    renderer: sending?.renderer ?? mixer,
    sampleRate: SAMPLE_RATE,
    channels: CHANNELS,
    lead: LEAD,
    players,
    available: installed,
    // Holds for whichever player takes over later, too.
    playerLatency: latency,
    onChange(name, message) {
      playerChanged(name, message)
    },
  })
  const { problems, unavailable } = opened
  if (!opened.stream) {
    sending?.send.close()
    return { output: undefined, problems, unavailable }
  }

  const { stream } = opened
  if (sending) {
    sending.send.heardFrame = () => stream.heardFrame()
  }

  const output = new StreamOutput(mixer, stream, LEAD, sending)
  playerChanged = (name, message) => {
    output.playerChanged(name, message)
  }

  return { output, problems, unavailable }
}
