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
  type PlayerProgress,
  type FilePlayer,
  type StreamPlayer,
} from '@gfargo/tsoundkit/players'
import { Limiter } from '@gfargo/tsoundkit/dsp'
import { encodeWav, Pcm16Encoder } from '@gfargo/tsoundkit/wav'
import { CHANNELS, Mixer, type PlayOptions } from './mixer.js'

export const SAMPLE_RATE = 44_100

export type Clock = () => number

/**
How far a player may run ahead of the clock (short of audio) before the
clock jumps forward to match. Reports come every few hundredths of a
second, so this keeps small jitter from moving the clock.
*/
const PLAYER_SYNC_TOLERANCE = 0.02

/**
How much audio may wait in front of a player beyond the lead before the
clock pulls back to drain it.
*/
const PLAYER_BACKLOG_TOLERANCE = 0.06

/**
How much audio, besides the lead, tDrums keeps waiting for a player past
what it says it has read. With less, SoX's sound broke up on a busy test
machine.
*/
export const READ_HEADROOM = 0.09

/**
How far ahead of the second a player is playing tDrums writes, when the
player reports that rather than how much it has read: enough for its sound
device and the next chunk it decodes, so it never runs dry.
*/
export const PLAY_HEADROOM = 0.12

/**
How long a player that has been playing may take no audio, and report no
progress, before it counts as stuck and is replaced, in seconds.
*/
export const STUCK_SECONDS = 1.5

/**
How long a new player may take to start reading, in seconds. Opening a sound
device can take a second or more (on macOS especially), and a player ended
for that starts slowly again, so it is given far longer than one that stalls
later.
*/
export const STARTUP_SECONDS = 8

export type Timers = {
  set: (callback: () => void, ms: number) => unknown
  clear: (handle: unknown) => void
  repeat: (callback: () => void, ms: number) => unknown
  clearRepeat: (handle: unknown) => void
}

export const realClock: Clock = () => performance.now() / 1000

export const realTimers: Timers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear(handle) {
    clearTimeout(handle as NodeJS.Timeout)
  },
  repeat: (callback, ms) => setInterval(callback, ms),
  clearRepeat(handle) {
    clearInterval(handle as NodeJS.Timeout)
  },
}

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
  stopAll(): void
  close(): void
}

/**
Something that takes raw 16-bit audio: normally a player's standard input.
*/
export type Sink = {
  write(chunk: Uint8Array): boolean
  onDrain(callback: () => void): void
  /**
  Stop the player now, dropping what it still holds.
  */
  close(): void
  /**
  End the stream but let the player play what it holds, so a fade written
  last is heard. Sinks without it are closed instead.
  */
  finish?(): void
}

/**
Seconds over which the sound fades out when the output closes, so quitting
while a cymbal rings stops without a click.
*/
export const CLOSE_FADE_SECONDS = 0.012

export type StreamOutputOptions = {
  name: string
  sink: Sink
  /**
  Seconds of audio to keep rendered ahead of the clock.
  */
  lead?: number
  sinkLatency?: number
  clock?: Clock
  timers?: Timers
  sampleRate?: number
  /**
  How long a new player may take to start reading. For tests.
  */
  startupSeconds?: number
}

/**
Mixes every sound in-process and streams the result to one long-running
player. Hits are placed on exact frames, so a pattern stays in time however
busy the app is, as long as rendering keeps `lead` ahead.
*/
export class StreamOutput implements AudioOutput {
  readonly kind = 'stream'
  readonly latency: number
  readonly mixer: Mixer
  onProblem?: (message: string) => void
  onPlayerChange?: (name: string | undefined, message: string) => void
  /**
  Called once when the player has stopped taking audio: for
  `STARTUP_SECONDS` after it started, or for `STUCK_SECONDS` once it has
  been reading.
  */
  onPlayerStuck?: () => void
  private readonly sounds = new Map<string, Float32Array>()
  /**
  Keeps loud hits under full scale without bending the sound.
  */
  private readonly limiter: Limiter
  private readonly encoder = new Pcm16Encoder()
  private sink: Sink
  private playerName: string
  private readonly lead: number
  private readonly clock: Clock
  private readonly timers: Timers
  private readonly sampleRate: number
  private startedAt: number
  private blocked = false
  private blockedSince = 0
  private stuckReported = false
  /**
  Whether the current player has shown that it reads: it drained, or
  reported progress.
  */
  private playerReading = false
  /**
  When the current player last reported progress.
  */
  private lastProgressAt: number | undefined
  /**
  When the current player was given the stream.
  */
  private playerStartedAt: number
  private readonly startupSeconds: number
  /**
  No player is taking audio: keep mixing on the clock without writing.
  */
  private stopped = false
  private isClosed = false
  /**
  Seconds of audio written before the current player started. A player's
  progress counts from its own start.
  */
  private playerOffset = 0
  private readonly interval: unknown

  constructor(options: StreamOutputOptions) {
    this.playerName = options.name
    this.sink = options.sink
    this.lead = options.lead ?? 0.04
    this.clock = options.clock ?? realClock
    this.timers = options.timers ?? realTimers
    this.sampleRate = options.sampleRate ?? SAMPLE_RATE
    this.startupSeconds = options.startupSeconds ?? STARTUP_SECONDS
    this.playerStartedAt = this.clock()
    this.mixer = new Mixer(this.sampleRate)
    this.limiter = new Limiter({ sampleRate: this.sampleRate })
    this.latency =
      this.lead +
      this.limiter.latency / this.sampleRate +
      (options.sinkLatency ?? 0.05)
    this.startedAt = this.clock()
    this.listenForDrain(this.sink)
    this.pump()
    this.interval = this.timers.repeat(() => {
      this.pump()
    }, 5)
  }

  get name(): string {
    return this.playerName
  }

  /**
  How many frames the limiter holds audio back to see peaks coming: every
  sound reaches the player this much after its frame is mixed.
  */
  get limiterDelay(): number {
    return this.limiter.latency
  }

  get closed(): boolean {
    return this.isClosed
  }

  now(): number {
    return this.clock() - this.startedAt
  }

  /**
  Send the audio to another player from now on. The mixer and clock carry
  on, so playback and recording go on where they were.
  */
  replacePlayer(sink: Sink, name: string): void {
    this.sink = sink
    this.playerName = name
    this.blocked = false
    this.stuckReported = false
    this.playerReading = false
    this.lastProgressAt = undefined
    this.playerStartedAt = this.clock()
    this.stopped = false
    this.playerOffset = this.mixer.frame / this.sampleRate
    this.listenForDrain(sink)
    // Give the new player a fresh lead of audio to open with.
    this.realign()
    this.pump()
  }

  /**
  The player has gone. Its pipe will never drain, so stop writing to it but
  keep mixing on the clock, so patterns and the playhead keep going.
  */
  playerStopped(): void {
    this.stopped = true
    this.blocked = false
  }

  load(id: string, sound: Float32Array): void {
    this.sounds.set(id, sound)
  }

  play(id: string, time: number, options?: PlayOptions): void {
    const sound = this.sounds.get(id)
    if (sound) {
      this.mixer.play(sound, this.frameFor(time), options)
    }
  }

  choke(group: string, time: number): void {
    this.mixer.choke(group, this.frameFor(time))
  }

  /**
  The frame for a sound at `time`. A pad hit now, or anything else asked for
  sooner than the lead, sounds one lead from now: the next frame still to be
  mixed could be anywhere from no time to a whole pump interval sooner,
  depending on when the hit came in between pumps, which made finger
  drumming uneven.
  */
  private frameFor(time: number): number {
    return Math.max(time, this.now() + this.lead) * this.sampleRate
  }

  stopAll(): void {
    this.mixer.stopAll()
  }

  close(): void {
    this.isClosed = true
    this.timers.clearRepeat(this.interval)
    if (this.blocked || this.stopped) {
      this.sink.close()
      return
    }

    // One last stretch that dies away to silence: cutting a player off
    // mid-wave clicks.
    const frames = Math.round(CLOSE_FADE_SECONDS * this.sampleRate)
    const audio = this.limiter.process(this.mixer.render(frames))
    for (let frame = 0; frame < frames; frame++) {
      const gain = 0.5 + 0.5 * Math.cos((Math.PI * (frame + 1)) / frames)
      audio[frame * CHANNELS] = audio[frame * CHANNELS]! * gain
      audio[frame * CHANNELS + 1] = audio[frame * CHANNELS + 1]! * gain
    }

    this.sink.write(this.encoder.encode(audio))
    if (this.sink.finish) {
      this.sink.finish()
    } else {
      this.sink.close()
    }
  }

  /**
  Line the clock up with how far the player has really got. The clock
  otherwise runs on wall time alone, so audio written before the player
  starts reading, or while it falls behind, waits in the pipe for good and
  every sound plays that much late.
  */
  syncToPlayer(progress: PlayerProgress): void {
    this.playerReading = true
    this.lastProgressAt = this.clock()
    const playerSeconds =
      'readSeconds' in progress
        ? this.playerOffset + progress.readSeconds + READ_HEADROOM
        : 'playingSeconds' in progress
          ? this.playerOffset + progress.playingSeconds + PLAY_HEADROOM
          : (this.mixer.frame - progress.queuedBytes / (CHANNELS * 2)) /
            this.sampleRate
    const drift = playerSeconds - this.now()
    // Catch up at once when the player is short of audio, but pull back only
    // from a real pile-up: nudging back on every report starves the player
    // in between and the sound breaks up.
    if (drift > PLAYER_SYNC_TOLERANCE || drift < -PLAYER_BACKLOG_TOLERANCE) {
      this.startedAt = this.clock() - playerSeconds
    }
  }

  /**
  Render audio up to `lead` seconds past the clock and hand it to the sink.
  */
  pump(): void {
    if (this.blocked) {
      this.checkStuck()
      return
    }

    const wanted = Math.floor((this.now() + this.lead) * this.sampleRate)
    let frames = wanted - this.mixer.frame
    if (frames <= 0) {
      return
    }

    // After a long stall, skip ahead instead of dumping a backlog.
    const maxFrames = Math.round(this.sampleRate * 0.25)
    if (frames > maxFrames) {
      this.realign(0)
      frames = Math.round(this.lead * this.sampleRate)
    }

    this.write(this.mixer.render(frames))
  }

  private write(mix: Float32Array): void {
    // Limited even with no player, so a new one picks up a current limiter.
    this.limiter.process(mix)
    // With no player, the patterns still keep time.
    if (this.stopped || this.sink.write(this.encoder.encode(mix))) {
      return
    }

    this.blocked = true
    this.blockedSince = this.clock()
  }

  private listenForDrain(sink: Sink): void {
    sink.onDrain(() => {
      if (sink !== this.sink) {
        return
      }

      this.blocked = false
      this.playerReading = true
      // The player fell behind: line the clock back up with what it has.
      this.realign()
    })
  }

  private checkStuck(): void {
    if (this.stuckReported) {
      return
    }

    // A player still opening its sound device reads nothing yet: give it
    // time. One that has been playing is stuck once it takes nothing and
    // reports nothing for a while.
    const waiting = this.playerReading
      ? this.clock() -
        Math.max(this.blockedSince, this.lastProgressAt ?? -Infinity)
      : this.clock() - this.playerStartedAt
    if (waiting <= (this.playerReading ? STUCK_SECONDS : this.startupSeconds)) {
      return
    }

    this.stuckReported = true
    this.onPlayerStuck?.()
  }

  /**
  Move the clock so that the mixer is `ahead` seconds ahead of it.
  */
  private realign(ahead = this.lead): void {
    this.startedAt = this.clock() - this.mixer.frame / this.sampleRate + ahead
  }
}

/**
A sink that writes to a child process's standard input.
*/
export const processSink = (child: ChildProcess): Sink => {
  const stdin = child.stdin!
  stdin.on('error', () => {
    // The player quit; the exit handler reports it.
  })
  return {
    write: (chunk) => !stdin.writable || stdin.write(chunk),
    onDrain(callback) {
      stdin.on('drain', callback)
    },
    close() {
      stdin.end()
      child.kill()
    },
    finish() {
      // Players stop on their own once they have played everything. One
      // that does not is stopped a little later, unless tDrums has quit.
      stdin.end()
      setTimeout(() => {
        child.kill()
      }, 2000).unref()
    },
  }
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

  stopAll(): void {
    for (const handle of this.pending) {
      this.timers.clear(handle)
    }

    this.pending.clear()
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
No sound, but a working clock, so patterns still run and draw.
*/
export class SilentOutput implements AudioOutput {
  readonly kind = 'silent'
  readonly name = 'off'
  readonly latency = 0
  private readonly startedAt: number

  constructor(private readonly clock: Clock = realClock) {
    this.startedAt = clock()
  }

  now(): number {
    return this.clock() - this.startedAt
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

  stopAll(): void {
    // Silent.
  }

  close(): void {
    // Nothing to close.
  }
}

export type OpenOutputOptions = {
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
Find the best way to make sound on this machine: a stream player if one is
installed and starts, then a file player, then silence.
*/
export const openOutput = async (
  options: OpenOutputOptions = {}
): Promise<OpenedOutput> => {
  const problems: string[] = []
  const { prefer, platform } = options
  if (prefer === 'none' || prefer === 'off') {
    return { output: new SilentOutput(), problems }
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
      ...streamPlayers(platform, 'tDrums').filter(
        (player) => prefer === undefined || player.name === prefer
      )
    )
  }

  for (const player of streamCandidates) {
    if (!isOnPath(player.command)) {
      if (player === custom) {
        problems.push(`Couldn't find ${player.command}`)
      }

      continue
    }

    // eslint-disable-next-line no-await-in-loop -- try players one at a time
    const result = await startStreamPlayer(
      player,
      streamCandidates,
      options.latency
    )
    if (typeof result === 'string') {
      problems.push(result)
      continue
    }

    return { output: result, problems }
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

  const filePlayer = fileCandidates.find((player) => isOnPath(player.command))
  if (customFile && !filePlayer) {
    problems.push(`Couldn't find ${customFile.command}`)
  }

  if (filePlayer) {
    return { output: new FileOutput(filePlayer), problems }
  }

  if (prefer !== undefined) {
    problems.push(`${prefer} isn't installed or isn't a known player`)
  }

  return { output: new SilentOutput(), problems }
}

/**
A running player process, as far as switching players needs it.
*/
export type PlayerProcess = {
  once(event: 'exit', listener: () => void): unknown
  kill(signal?: NodeJS.Signals): unknown
}

export type LaunchCallbacks = {
  /**
  Called at once with the new player's input, so it gets audio to open with.
  */
  attach: (sink: Sink) => void
  onProgress: (progress: PlayerProgress) => void
}

/**
Start a player, or return why it couldn't start.
*/
export type LaunchPlayer = (
  player: StreamPlayer,
  callbacks: LaunchCallbacks
) => Promise<PlayerProcess | string>

/**
How long a new player must keep running to count as started, in ms: one
with no audio device usually quits straight away.
*/
const SETTLE_MS = 300

/**
The reason a player gave for quitting. The last line naming a failure is
the useful one: ALSA, for one, prints configuration noise first.
*/
export const failureReason = (stderr: string, code: unknown): string => {
  const lines = stderr
    .trim()
    .split('\n')
    .filter((line) => line.trim() !== '')
  const reason =
    lines.findLast((line) => /fail|error/iv.test(line)) ?? lines.at(-1)
  return reason ?? `quit with code ${String(code)}`
}

/**
Start a stream player and give it a moment to settle.
*/
export const launchStreamPlayer: LaunchPlayer = async (
  player,
  { attach, onProgress }
) =>
  new Promise((resolve) => {
    let child: ChildProcess
    try {
      child = spawn(player.command, player.args(SAMPLE_RATE, CHANNELS), {
        stdio: ['pipe', 'ignore', 'pipe'],
        windowsHide: true,
      })
    } catch (error) {
      resolve(`${player.name}: ${String(error)}`)
      return
    }

    let settled = false
    let errorText = ''
    let partial = ''
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (chunk: string) => {
      const lines = (partial + chunk).split(/[\n\r]/v)
      partial = lines.pop() ?? ''
      for (const line of lines) {
        const progress = player.progress?.(line)
        if (progress) {
          onProgress(progress)
        } else if (!settled && line.trim() !== '') {
          errorText += line + '\n'
        }
      }
    })

    const sink = processSink(child)
    const fail = (reason: string) => {
      if (settled) {
        return
      }

      settled = true
      clearTimeout(timer)
      sink.close()
      resolve(`${player.name}: ${reason}`)
    }

    child.once('error', (error) => {
      fail(error.message)
    })
    child.once('exit', (code) => {
      fail(failureReason(errorText, code))
    })

    // Start streaming at once so the player has data to open with.
    attach(sink)

    const timer = setTimeout(() => {
      settled = true
      const kill = () => {
        child.kill()
      }

      process.once('exit', kill)
      child.once('exit', () => {
        process.off('exit', kill)
      })
      resolve(child)
    }, SETTLE_MS)
  })

export type PlayerSwitcherOptions = {
  output: StreamOutput
  player: StreamPlayer
  process: PlayerProcess
  /**
  Players to move to, in order, if this one stops. The one that stopped is
  tried once more first.
  */
  candidates: readonly StreamPlayer[]
  launch?: LaunchPlayer
  available?: (player: StreamPlayer) => boolean
  clock?: Clock
  /**
  At most this many switches in `windowSeconds`; after that, sound stops.
  */
  maxSwitches?: number
  windowSeconds?: number
}

/**
Keeps sound going when the player quits or stops reading mid-session, by
moving the stream to another player. The output's mixer and clock carry on
through the switch, so nothing else notices.
*/
export class PlayerSwitcher {
  private readonly output: StreamOutput
  private readonly candidates: readonly StreamPlayer[]
  private readonly launch: LaunchPlayer
  private readonly available: (player: StreamPlayer) => boolean
  private readonly clock: Clock
  private readonly maxSwitches: number
  private readonly windowSeconds: number
  private readonly switches: number[] = []
  private current: StreamPlayer
  private process: PlayerProcess

  constructor(options: PlayerSwitcherOptions) {
    this.output = options.output
    this.current = options.player
    this.process = options.process
    this.candidates = options.candidates
    this.launch = options.launch ?? launchStreamPlayer
    this.available = options.available ?? ((player) => isOnPath(player.command))
    this.clock = options.clock ?? realClock
    this.maxSwitches = options.maxSwitches ?? 3
    this.windowSeconds = options.windowSeconds ?? 60
    this.output.onPlayerStuck = () => {
      // A player that won't read may not answer a polite signal either.
      this.process.kill('SIGKILL')
    }

    this.watch(this.process)
  }

  private watch(child: PlayerProcess): void {
    this.process = child
    child.once('exit', () => {
      if (child === this.process) {
        void this.replace()
      }
    })
  }

  private async replace(): Promise<void> {
    const { output } = this
    if (output.closed) {
      return
    }

    const stopped = this.current.name
    output.playerStopped()
    const now = this.clock()
    while (
      this.switches.length > 0 &&
      now - this.switches[0]! >= this.windowSeconds
    ) {
      this.switches.shift()
    }

    if (this.switches.length >= this.maxSwitches) {
      this.giveUp(
        'Sound players keep stopping, so sound is off. Restart tDrums to try again.'
      )
      return
    }

    // Try the same player again first, unless it already stopped once in
    // this window: then the others come first.
    const others = this.candidates.filter((player) => player !== this.current)
    const order = (
      this.switches.length === 0
        ? [this.current, ...others]
        : [...others, this.current]
    ).filter((player) => this.available(player))
    this.switches.push(now)
    for (const player of order) {
      // eslint-disable-next-line no-await-in-loop -- try players one at a time
      const result = await this.launch(player, {
        attach(sink) {
          output.replacePlayer(sink, player.name)
        },
        onProgress(progress) {
          output.syncToPlayer(progress)
        },
      })
      if (output.closed) {
        if (typeof result !== 'string') {
          result.kill()
        }

        return
      }

      if (typeof result === 'string') {
        output.playerStopped()
        continue
      }

      this.current = player
      this.watch(result)
      output.onPlayerChange?.(
        player.name,
        player.name === stopped
          ? `${stopped} stopped, so it was restarted`
          : `${stopped} stopped, so sound moved to ${player.name}`
      )
      return
    }

    this.giveUp(
      `${stopped} stopped and no other player started, so there's no sound`
    )
  }

  private giveUp(message: string): void {
    this.output.playerStopped()
    this.output.onPlayerChange?.(undefined, message)
    this.output.onProblem?.(message)
  }
}

/**
Start a stream player for a new output, and keep it going if it stops.
*/
const startStreamPlayer = async (
  player: StreamPlayer,
  candidates: readonly StreamPlayer[],
  latency?: number
): Promise<StreamOutput | string> => {
  let output: StreamOutput | undefined
  const result = await launchStreamPlayer(player, {
    attach(sink) {
      output = new StreamOutput({
        name: player.name,
        sink,
        sinkLatency: latency ?? player.latency,
      })
    },
    onProgress(progress) {
      output?.syncToPlayer(progress)
    },
  })
  if (typeof result === 'string') {
    output?.close()
    return result
  }

  // eslint-disable-next-line no-new -- it watches the player from here on
  new PlayerSwitcher({ output: output!, player, process: result, candidates })
  return output!
}
