import test from 'ava'
import {
  fadeEdges,
  filter,
  noise,
  normalize,
  trimSilence,
} from '../audio/dsp.js'
import { CHANNELS, Mixer, softClip } from '../audio/mixer.js'
import {
  PLAY_HEADROOM,
  READ_HEADROOM,
  StreamOutput,
  type Sink,
} from '../audio/output.js'
import {
  ffplayProgress,
  filePlayers,
  parseFilePlayer,
  parseStreamPlayer,
  splitCommand,
  soxProgress,
  streamPlayers,
} from '../audio/players.js'
import { decodeWav, encodeWav, resample } from '../audio/wav.js'
import { FakeTime } from './helpers.js'

const ones = (length: number) => new Float32Array(length).fill(1)

test('WAV files survive a round trip', (t) => {
  const samples = Float32Array.from([0, 0.5, -0.5, 1, -1, 0.25])
  const bytes = encodeWav(samples, 22_050)
  t.is(String.fromCodePoint(...bytes.subarray(0, 4)), 'RIFF')
  t.is(bytes.length, 44 + samples.length * 2)
  const decoded = decodeWav(bytes)
  t.is(decoded.sampleRate, 22_050)
  t.is(decoded.channels, 1)
  for (const [index, value] of samples.entries()) {
    t.true(Math.abs(decoded.data[index]! - value) < 0.001)
  }
})

test('stereo WAV files are mixed down to mono', (t) => {
  const decoded = decodeWav(
    encodeWav(Float32Array.from([1, 0, 0.5, 0.5]), 44_100, 2)
  )
  t.is(decoded.channels, 2)
  t.is(decoded.data.length, 2)
  t.true(Math.abs(decoded.data[0]! - 0.5) < 0.001)
  t.true(Math.abs(decoded.data[1]! - 0.5) < 0.001)
})

test('decodes 24-bit and float WAV files', (t) => {
  const header = (format: number, bits: number, dataSize: number) => {
    const bytes = new Uint8Array(44 + dataSize)
    const view = new DataView(bytes.buffer)
    bytes.set(new TextEncoder().encode('RIFF'), 0)
    view.setUint32(4, 36 + dataSize, true)
    bytes.set(new TextEncoder().encode('WAVEfmt '), 8)
    view.setUint32(16, 16, true)
    view.setUint16(20, format, true)
    view.setUint16(22, 1, true)
    view.setUint32(24, 8000, true)
    view.setUint16(34, bits, true)
    bytes.set(new TextEncoder().encode('data'), 36)
    view.setUint32(40, dataSize, true)
    return { bytes, view }
  }

  const int24 = header(1, 24, 6)
  // -0.5 and 0.25 as 24-bit little endian.
  int24.bytes.set([0x00, 0x00, 0xc0, 0x00, 0x00, 0x20], 44)
  const decoded24 = decodeWav(int24.bytes)
  t.deepEqual([...decoded24.data], [-0.5, 0.25])

  const float = header(3, 32, 8)
  float.view.setFloat32(44, 0.75, true)
  float.view.setFloat32(48, -0.125, true)
  t.deepEqual([...decodeWav(float.bytes).data], [0.75, -0.125])
})

test('rejects files that are not WAV', (t) => {
  t.throws(() => decodeWav(new TextEncoder().encode('not a wave file')), {
    message: /not a WAV/v,
  })
})

test('resampling changes the length', (t) => {
  const data = Float32Array.from({ length: 100 }, (_, index) => index / 100)
  t.is(resample(data, 100, 50).length, 50)
  t.is(resample(data, 50, 100).length, 200)
  t.is(resample(data, 100, 100), data)
})

test('the mixer plays a sound at its frame, panned', (t) => {
  const mixer = new Mixer(1000, 8, 1)
  mixer.play(ones(4), 2, { pan: -1, gain: 0.5 })
  const out = mixer.render(8)
  t.is(out.length, 8 * CHANNELS)
  // Silent before frame 2.
  t.is(out[0], 0)
  t.is(out[2], 0)
  // Hard left: all in the left channel.
  t.true(out[4]! > 0.4)
  t.is(out[5], 0)
  t.is(mixer.frame, 8)
  t.is(mixer.activeVoices, 0)
})

test('a sound scheduled in the past starts at once', (t) => {
  const mixer = new Mixer(1000, 8, 1)
  mixer.render(10)
  mixer.play(ones(2), 3)
  const out = mixer.render(4)
  t.true(out[0]! > 0)
})

test('a choke group cuts the earlier sound', (t) => {
  const mixer = new Mixer(1000, 8, 1)
  mixer.play(ones(100), 0, { chokeGroup: 'hat' })
  mixer.render(10)
  mixer.play(new Float32Array(100), 10, { chokeGroup: 'hat' })
  const out = mixer.render(50)
  // The open hat fades out within a few milliseconds.
  t.is(out.at(-2), 0)
})

test('the mixer drops the oldest voice when full', (t) => {
  const mixer = new Mixer(1000, 2, 1)
  for (let index = 0; index < 4; index++) {
    mixer.play(ones(1000), 0)
  }

  mixer.render(100)
  t.true(mixer.activeVoices <= 3)
})

test('soft clipping keeps the output in range', (t) => {
  t.is(softClip(0.5), 0.5)
  t.true(softClip(3) < 1)
  t.true(softClip(-3) > -1)
  t.true(softClip(0.9) < 0.9)
})

test('noise is repeatable and in range', (t) => {
  const a = noise(7)
  const b = noise(7)
  for (let index = 0; index < 100; index++) {
    const value = a()
    t.is(value, b())
    t.true(value >= -1 && value <= 1)
  }
})

test('dsp helpers shape a sound', (t) => {
  const sound = Float32Array.from({ length: 1000 }, (_, index) =>
    Math.sin(index / 3)
  )
  const peak = (data: Float32Array) => {
    let highest = 0
    for (const value of data) {
      highest = Math.max(highest, Math.abs(value))
    }

    return highest
  }

  const quiet = sound.map((value) => value * 0.1)
  const louder = normalize(quiet)
  t.true(Math.abs(peak(louder) - 0.9) < 0.01)
  const lowered = filter(Float32Array.from(sound), {
    type: 'lowpass',
    frequency: 100,
    q: 0.7,
    sampleRate: 44_100,
  })
  t.true(peak(lowered) < peak(sound))
  const faded = fadeEdges(Float32Array.from(sound), 44_100)
  t.is(Math.abs(faded[0]!), 0)
  t.is(Math.abs(faded.at(-1)!), 0)
  const padded = new Float32Array(2000)
  padded.set(sound)
  t.true(trimSilence(padded).length < 2000)
})

test('players are chosen per platform', (t) => {
  t.deepEqual(
    streamPlayers('linux').map((player) => player.name),
    ['pacat', 'aplay', 'sox', 'ffplay']
  )
  t.true(filePlayers('darwin').some((player) => player.name === 'afplay'))
  t.true(
    filePlayers('win32').some((player) => player.command.includes('powershell'))
  )
})

test('custom player commands take placeholders', (t) => {
  const file = parseFilePlayer('mpv --really-quiet {file}')
  t.is(file?.command, 'mpv')
  t.deepEqual(file?.args('/tmp/a.wav'), ['--really-quiet', '/tmp/a.wav'])
  t.deepEqual(parseFilePlayer('afplay')?.args('x.wav'), ['x.wav'])
  const stream = parseStreamPlayer('mystream -r {rate} -c {channels}')
  t.deepEqual(stream?.args(48_000, 2), ['-r', '48000', '-c', '2'])
  t.is(parseFilePlayer(' '.repeat(3)), undefined)
})

const fakeSink = () => {
  const chunks: Uint8Array[] = []
  let full = false
  let drain: (() => void) | undefined
  const sink: Sink = {
    write(chunk) {
      chunks.push(chunk)
      return !full
    },
    onDrain(callback) {
      drain = callback
    },
    close() {
      // Nothing to close.
    },
  }
  return {
    sink,
    chunks,
    frames: () => chunks.reduce((sum, chunk) => sum + chunk.length, 0) / 4,
    fill(value: boolean) {
      full = value
    },
    drain: () => drain?.(),
  }
}

test('the stream output keeps a small lead of audio', (t) => {
  const time = new FakeTime()
  const fake = fakeSink()
  const output = new StreamOutput({
    name: 'test',
    sink: fake.sink,
    clock: time.clock,
    timers: time.timers,
    sampleRate: 1000,
    lead: 0.04,
  })
  t.is(fake.frames(), 40)
  time.advance(0.1)
  // 100 ms of time plus the 40 ms lead.
  t.true(Math.abs(fake.frames() - 140) <= 6)
  t.true(Math.abs(output.now() - 0.1) < 0.001)
  output.close()
})

test('the stream output mixes scheduled sounds at the right frame', (t) => {
  const time = new FakeTime()
  const fake = fakeSink()
  const output = new StreamOutput({
    name: 'test',
    sink: fake.sink,
    clock: time.clock,
    timers: time.timers,
    sampleRate: 1000,
    lead: 0.04,
  })
  output.load('beep', ones(10))
  output.play('beep', 0.1)
  time.advance(0.2)
  const all = new Uint8Array(fake.frames() * 4)
  let offset = 0
  for (const chunk of fake.chunks) {
    all.set(chunk, offset)
    offset += chunk.length
  }

  const view = new DataView(all.buffer)
  let firstLoud: number | undefined
  for (let frame = 0; frame < fake.frames(); frame++) {
    if (view.getInt16(frame * 4, true) !== 0) {
      firstLoud = frame
      break
    }
  }

  t.is(firstLoud, 100)
  output.close()
})

test('the stream output waits when the player is full', (t) => {
  const time = new FakeTime()
  const fake = fakeSink()
  const output = new StreamOutput({
    name: 'test',
    sink: fake.sink,
    clock: time.clock,
    timers: time.timers,
    sampleRate: 1000,
  })
  fake.fill(true)
  time.advance(0.02)
  const before = fake.frames()
  time.advance(0.1)
  t.is(fake.frames(), before)
  fake.fill(false)
  fake.drain()
  time.advance(0.01)
  t.true(fake.frames() > before)
  output.close()
})

const streamOutput = () => {
  const time = new FakeTime()
  const fake = fakeSink()
  const output = new StreamOutput({
    name: 'test',
    sink: fake.sink,
    clock: time.clock,
    timers: time.timers,
    sampleRate: 1000,
    lead: 0.04,
  })
  output.load('beep', ones(10))
  const firstLoud = () => {
    let offset = 0
    for (const chunk of fake.chunks) {
      const view = new DataView(chunk.buffer, chunk.byteOffset, chunk.length)
      for (let index = 0; index < chunk.length; index += 4) {
        if (view.getInt16(index, true) !== 0) {
          return offset + index / 4
        }
      }

      offset += chunk.length / 4
    }

    return undefined
  }

  return { time, fake, output, firstLoud }
}

test('a player that starts reading late does not leave every hit late', (t) => {
  const { time, fake, output, firstLoud } = streamOutput()
  // A second of audio goes out, but the player has only read a fifth of it.
  time.advance(1)
  output.syncToPlayer({ readSeconds: 0.2 })
  t.true(Math.abs(output.now() - (0.2 + READ_HEADROOM)) < 1e-9)
  // Nothing more goes out until the player has caught up.
  const written = fake.frames()
  time.advance(0.5)
  t.is(fake.frames(), written)
  time.advance(0.5)
  // From then on the stream stays a little ahead of the player.
  output.syncToPlayer({ readSeconds: 1.2 })
  const pressedAt = output.now()
  output.play('beep', pressedAt)
  time.advance(0.1)
  const delay = firstLoud()! / 1000 - pressedAt
  t.true(delay >= -0.001, `${delay}`)
  t.true(delay <= 0.04 + 0.001, `${delay}`)
  output.close()
})

test('a player with an empty queue gets the next lead of audio at once', (t) => {
  const { time, fake, output } = streamOutput()
  time.advance(1)
  // The player says its queue is empty: it has read everything written.
  output.syncToPlayer({ queuedBytes: 0 })
  t.true(Math.abs(output.now() - fake.frames() / 1000) < 1e-9)
  // A full queue reads as the player being that far behind.
  output.syncToPlayer({ queuedBytes: 1000 * 4 * 0.5 })
  t.true(Math.abs(output.now() - (fake.frames() / 1000 - 0.5)) < 1e-9)
  output.close()
})

test('small differences from the player leave the clock alone', (t) => {
  const { time, output } = streamOutput()
  time.advance(1)
  const before = output.now()
  const inStep = before - READ_HEADROOM
  output.syncToPlayer({ readSeconds: inStep - 0.04 })
  output.syncToPlayer({ readSeconds: inStep + 0.01 })
  t.is(output.now(), before)
  // A player short of audio is caught up at once, a real pile-up drained.
  output.syncToPlayer({ readSeconds: inStep + 0.05 })
  t.true(Math.abs(output.now() - (before + 0.05)) < 1e-9)
  output.syncToPlayer({ readSeconds: inStep - 0.2 })
  t.true(Math.abs(output.now() - (before - 0.2)) < 1e-9)
  output.close()
})

test('a player that reports what it is playing gets headroom past it', (t) => {
  const { time, fake, output } = streamOutput()
  time.advance(1)
  // The player is 0.5 s in, with half a second queued up behind it.
  output.syncToPlayer({ playingSeconds: 0.5 })
  t.true(Math.abs(output.now() - (0.5 + PLAY_HEADROOM)) < 1e-9)
  const written = fake.frames()
  time.advance(0.3)
  t.is(fake.frames(), written)
  time.advance(0.2)
  t.true(fake.frames() > written)
  output.close()
})

test('reads the progress SoX and ffplay print', (t) => {
  t.deepEqual(
    soxProgress(
      'In:0.00% 00:00:01.23 [00:00:00.00] Out:27.1k [      |      ]        Clip:0    '
    ),
    { readSeconds: 1.23 }
  )
  t.deepEqual(soxProgress('In:0.00% 01:02:03.50 [00:00:00.00] Out:0'), {
    readSeconds: 3723.5,
  })
  t.is(soxProgress('  Encoding: Signed PCM'), undefined)
  t.is(soxProgress('play FAIL sox: no default audio device'), undefined)
  t.deepEqual(
    ffplayProgress(
      '   1.23 M-A:  0.000 fd=   0 aq=   12KB vq=    0KB sq=    0B f=0/0   '
    ),
    { playingSeconds: 1.23 }
  )
  t.deepEqual(
    ffplayProgress(
      '    nan M-A:    nan fd=   0 aq=    0KB vq=    0KB sq=    0B f=0/0'
    ),
    { queuedBytes: 0 }
  )
  t.is(ffplayProgress('pipe:: Invalid data found'), undefined)
  // Both players are asked to report progress, or there'd be none to read.
  const [sox, ffplay] = streamPlayers('darwin')
  t.true(sox?.args(44_100, 2).includes('-S'))
  t.false(sox?.args(44_100, 2).includes('-q'))
  t.true(ffplay?.args(44_100, 2).includes('-stats'))
})

test('custom commands keep quoted words and backslash-escaped spaces together', (t) => {
  t.deepEqual(splitCommand(`sh -c 'cat > /dev/null'`), [
    'sh',
    '-c',
    'cat > /dev/null',
  ])
  t.deepEqual(splitCommand('"/Applications/My Player/play" -q'), [
    '/Applications/My Player/play',
    '-q',
  ])
  t.deepEqual(splitCommand(String.raw`/opt/my\ player "say \"hi\""`), [
    '/opt/my player',
    'say "hi"',
  ])
  t.deepEqual(splitCommand(String.raw`C:\Tools\mpv.exe {file}`), [
    String.raw`C:\Tools\mpv.exe`,
    '{file}',
  ])
  t.deepEqual(splitCommand(`  a  ''  b `), ['a', '', 'b'])
})

test('{file} is replaced inside a word too', (t) => {
  const player = parseFilePlayer('"/opt/my player" --audio-file={file} -q')!
  t.is(player.command, '/opt/my player')
  t.deepEqual(player.args('x.wav'), ['--audio-file=x.wav', '-q'])
})
