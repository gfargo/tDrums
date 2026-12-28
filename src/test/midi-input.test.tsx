import fs from 'node:fs'
import path from 'node:path'
import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import type {
  MidiInputEvent,
  MidiInputListener,
} from '@gfargo/tsoundkit/midi-input'
import {
  eventually,
  FakeTime,
  kittyKey,
  temporaryFolder,
} from '@gfargo/tsoundkit/testing'
import { createBank } from '../bank.js'
import {
  levelForVelocity,
  midiHit,
  MIDI_VELOCITY,
  trackForNote,
} from '../drums/midi.js'
import { padIndex, PADS, type PadId } from '../drums/pads.js'
import { DrumMachine } from '../machine.js'
import { createPattern, getStep } from '../sequencer/pattern.js'
import { readSettings, startOptions } from '../settings.js'
import App from '../ui/app.js'
import { helpOf } from '../ui/help.js'
import { RecordingOutput } from './helpers.js'

const KICK = padIndex('kick')
const SNARE = padIndex('snare')

/**
A MIDI device the test plays, plugged in from the start or later.
*/
const fakeMidi = (...plugged: string[]) => {
  const devices = [...plugged]
  let listener: MidiInputListener | undefined
  const send = (event: MidiInputEvent) => {
    listener?.event?.(event)
  }

  const from = (note: number, channel: number) => ({
    device: 'Pads',
    channel,
    key: `midi 0 ${channel} ${note}`,
    note,
  })
  return {
    midi: {
      devices,
      listen(next: MidiInputListener) {
        listener = next
        return () => {
          listener = undefined
        }
      },
    },
    listening: () => listener !== undefined,
    send,
    strike(note: number, velocity = 92, channel = 0) {
      send({ type: 'noteOn', ...from(note, channel), velocity })
    },
    letGo(note: number, channel = 0) {
      send({ type: 'noteOff', ...from(note, channel) })
    },
    plugIn(name: string) {
      devices.push(name)
      listener?.devices?.({ connected: [name], gone: [] })
    },
    pullOut(name: string) {
      devices.splice(devices.indexOf(name), 1)
      listener?.devices?.({ connected: [], gone: [name] })
    },
    problem(text: string) {
      listener?.problem?.(text)
    },
  }
}

const start = async (...plugged: string[]) => {
  const time = new FakeTime()
  const output = new RecordingOutput(time.clock)
  const bank = createBank()
  const machine = new DrumMachine({
    output,
    bank: {
      ...bank,
      tempo: 120,
      patterns: bank.patterns.map(() => createPattern(PADS.length)),
    },
    timers: time.timers,
    countIn: 0,
  })
  const pads = fakeMidi(...plugged)
  const app = render(
    <App
      machine={machine}
      outputName="test"
      outputKind="silent"
      midi={pads.midi}
    />
  )
  await eventually(
    () => pads.listening() && app.stdin.listenerCount('readable') > 0
  )
  return { ...pads, ...app, machine, output, time }
}

test('every pad plays from the note it exports as', (t) => {
  for (const [track, pad] of PADS.entries()) {
    t.is(trackForNote(pad.midi), track, pad.id)
  }
})

test("General MIDI's other kicks, snares, hats, toms and cymbals play the nearest pad", (t) => {
  const expected: Record<number, PadId> = {
    35: 'kick',
    40: 'snare',
    41: 'lowTom',
    43: 'lowTom',
    44: 'closedHat',
    48: 'midTom',
    52: 'crash',
    53: 'ride',
    55: 'crash',
    57: 'crash',
    59: 'ride',
  }
  for (const [note, id] of Object.entries(expected)) {
    t.is(trackForNote(Number(note)), padIndex(id), note)
  }

  // Tambourine and vibraslap have no pad, nor do notes past the drums.
  for (const note of [0, 34, 54, 58, 60, 127]) {
    t.is(trackForNote(note), undefined, String(note))
  }
})

test('all 16 pads of a controller on notes 36 to 51 play, on 11 of the 12 pads', (t) => {
  const tracks = Array.from(
    { length: 16 },
    (_, index) => midiHit({ note: 36 + index, velocity: 92 })?.track
  )
  t.false(tracks.includes(undefined))
  // The cowbell, on 56, is past them.
  t.is(new Set(tracks).size, 11)
  t.false(tracks.includes(padIndex('cowbell')))
})

test('velocity gives ghost, normal and accent, as exports write them', (t) => {
  for (const level of [1, 2, 3] as const) {
    t.is(levelForVelocity(MIDI_VELOCITY[level]), level)
  }

  t.deepEqual(
    [1, 68, 69, 108, 109, 127].map((velocity) => levelForVelocity(velocity)),
    [1, 1, 2, 2, 3, 3]
  )
})

test('MIDI hits play the pads on any channel, as hard as they are struck', async (t) => {
  const { strike, letGo, send, output, unmount } = await start()
  strike(36, 30, 0)
  strike(38, 90, 9)
  strike(38, 127, 4)
  // Letting go, the pedal, knobs and the wheel play nothing.
  letGo(36, 0)
  send({ type: 'pedal', down: true })
  send({
    type: 'control',
    device: 'Pads',
    channel: 0,
    controller: 1,
    value: 9,
  })
  send({ type: 'pitchBend', device: 'Pads', channel: 0, value: 1 })
  t.deepEqual(output.ids(), ['kick', 'snare', 'snare'])
  const [, normal, accent] = output.played.map((hit) => hit.options.gain!)
  t.true(normal! < accent!)
  unmount()
})

test('a closed hat from MIDI is in the choke group of the open one', async (t) => {
  const { strike, output, unmount } = await start()
  strike(46)
  strike(44)
  t.deepEqual(output.ids(), ['openHat', 'closedHat'])
  t.deepEqual(
    output.played.map((hit) => hit.options.chokeGroup),
    ['hat', 'hat']
  )
  unmount()
})

test('MIDI hits are recorded at their level, and Backspace takes them back', async (t) => {
  const { strike, letGo, stdin, machine, time, unmount } = await start()
  machine.toggleRecord()
  time.advance(0.5)
  strike(36, 30)
  letGo(36)
  time.advance(0.25)
  strike(38, 127)
  letGo(38)
  const recorded = (track: number) =>
    Array.from({ length: 16 }, (_, step) =>
      getStep(machine.currentPattern, track, step)
    ).filter((level) => level > 0)
  t.deepEqual(recorded(KICK), [1])
  t.deepEqual(recorded(SNARE), [3])
  stdin.write('\u{7F}')
  t.true(await eventually(() => recorded(SNARE).length === 0))
  t.deepEqual(recorded(KICK), [1])
  unmount()
  machine.dispose()
})

test('note repeat rolls a MIDI pad until nothing holds it', async (t) => {
  const { strike, letGo, output, machine, time, unmount } = await start()
  machine.toggleNoteRepeat()
  machine.togglePlay()
  strike(35)
  strike(36)
  time.advance(0.5)
  const kicks = () => output.ids().filter((id) => id === 'kick').length
  const rolled = kicks()
  t.true(rolled > 2)
  // The other note on the same pad still holds it.
  letGo(35)
  time.advance(0.5)
  const held = kicks()
  t.true(held > rolled)
  letGo(36)
  time.advance(0.5)
  t.is(kicks(), held)
  unmount()
  machine.dispose()
})

test('a pad held by its key too goes on repeating after the MIDI pad is let go', async (t) => {
  const { strike, letGo, stdin, output, machine, time, unmount } = await start()
  machine.toggleNoteRepeat()
  machine.togglePlay()
  const kicks = () => output.ids().filter((id) => id === 'kick').length
  stdin.write(kittyKey('z'))
  t.true(await eventually(() => kicks() === 1))
  strike(36)
  letGo(36)
  const before = kicks()
  time.advance(0.5)
  t.true(kicks() > before)
  unmount()
  machine.dispose()
})

test('Esc lets go of a MIDI pad', async (t) => {
  const { strike, stdin, output, machine, time, unmount } = await start()
  machine.toggleNoteRepeat()
  machine.togglePlay()
  strike(36)
  stdin.write('\u{1B}')
  t.true(await eventually(() => output.stopped > 0))
  time.advance(0.25)
  const before = output.ids().length
  time.advance(0.5)
  t.is(output.ids().length, before)
  unmount()
  machine.dispose()
})

test('a MIDI hit plays behind the help, and calls off a question', async (t) => {
  const { strike, stdin, lastFrame, output, machine, unmount } = await start()
  machine.toggleStep(KICK, 0)
  // Switching a step on plays it.
  const before = output.ids().length
  stdin.write('\\')
  t.true(await eventually(() => lastFrame()?.includes('again to clear')))
  strike(38)
  t.true(await eventually(() => !lastFrame()?.includes('again to clear')))
  stdin.write('?')
  t.true(await eventually(() => lastFrame()?.includes('play (Shift: accent)')))
  strike(36)
  t.deepEqual(output.ids().slice(before), ['snare', 'kick'])
  unmount()
})

test('a note no pad is on plays nothing, and is explained once', async (t) => {
  const { strike, stdin, lastFrame, output, machine, unmount } = await start()
  strike(60)
  t.true(
    await eventually(() =>
      lastFrame()?.includes('No pad plays MIDI note 60: try 36 kick')
    )
  )
  t.deepEqual(output.ids(), [])
  stdin.write('\u{1B}')
  t.true(await eventually(() => !lastFrame()?.includes('No pad plays')))
  strike(61)
  t.is(machine.getState().message, undefined)
  unmount()
})

test('the header names the device, plugged in or out while playing', async (t) => {
  const { plugIn, pullOut, problem, lastFrame, unmount } = await start()
  t.false(lastFrame()?.includes('midi'))
  problem("Couldn't open the MIDI device MPD218")
  t.true(await eventually(() => lastFrame()?.includes("Couldn't open")))
  plugIn('MPD218')
  t.true(await eventually(() => lastFrame()?.includes('midi: MPD218')))
  // Connecting puts the problem away.
  t.true(lastFrame()?.includes('MPD218 connected'))
  pullOut('MPD218')
  t.true(await eventually(() => !lastFrame()?.includes('midi: MPD218')))
  t.true(await eventually(() => lastFrame()?.includes('MPD218 unplugged')))
  unmount()
})

test('a device there from the start is in the header', async (t) => {
  const { lastFrame, unmount } = await start('MPD218')
  t.true(await eventually(() => lastFrame()?.includes('midi: MPD218')))
  unmount()
})

test('the help says what a MIDI device plays, while there is one', (t) => {
  const notes = (midi: readonly string[]) =>
    helpOf({ width: 100, height: 40, mode: 'native', midi }).notes
  t.deepEqual(notes([]), [])
  t.regex(notes(['MPD218'])[0]!, /^MIDI: MPD218 plays the pads/v)
  t.regex(notes(['MPD218', 'Keys'])[0]!, /^MIDI: MPD218, Keys play the pads/v)
})

test('midi is auto unless the settings file or --midi says', (t) => {
  t.is(startOptions({}, {}).midi, 'auto')
  t.is(startOptions({ midi: 'mpd' }, {}).midi, 'mpd')
  t.is(startOptions({ midi: 'mpd' }, { midi: 'off' }).midi, 'off')
})

test('the settings file takes midi, and turns down a blank one', (t) => {
  const file = path.join(temporaryFolder('tdrums-midi-', t), 'settings.json')
  fs.writeFileSync(file, JSON.stringify({ midi: 'mpd' }))
  t.deepEqual(readSettings(file), { settings: { midi: 'mpd' }, problems: [] })
  fs.writeFileSync(file, JSON.stringify({ midi: ' ' }))
  const { settings, problems } = readSettings(file)
  t.deepEqual(settings, {})
  t.regex(
    problems[0]!,
    /"midi" in .* must be auto, off or part of a MIDI device name/v
  )
})
