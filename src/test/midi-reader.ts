/**
Reads a Standard MIDI File back, so tests check what an export holds rather
than how many bytes it has.
*/
export type ReadNote = {
  tick: number
  channel: number
  note: number
  velocity: number
  duration: number
}

export type ReadMidi = {
  format: number
  tracks: number
  ticksPerBeat: number
  /**
  Beats per minute, from the tempo meta event.
  */
  tempo: number | undefined
  name: string | undefined
  timeSignature: [number, number] | undefined
  notes: ReadNote[]
  /**
  The tick each track's end-of-track event is on.
  */
  ends: number[]
  /**
  Note-on and note-off events in file order, as [tick, 'on' | 'off', note].
  */
  order: Array<[number, 'on' | 'off', number]>
}

export const readMidi = (bytes: Uint8Array): ReadMidi => {
  let index = 0
  const text = (length: number) => {
    const start = index
    index += length
    return new TextDecoder().decode(bytes.subarray(start, index))
  }

  if (text(4) !== 'MThd') {
    throw new Error('Not a MIDI file')
  }

  const word = () => {
    const value = (bytes[index]! << 8) | bytes[index + 1]!
    index += 2
    return value
  }

  const long = () => (word() << 16) | word()
  const variable = () => {
    let value = 0
    let byte: number
    do {
      byte = bytes[index++]!
      value = value * 128 + (byte & 0x7f)
    } while (byte >= 128)

    return value
  }

  long()
  const result: ReadMidi = {
    format: word(),
    tracks: word(),
    ticksPerBeat: word(),
    tempo: undefined,
    name: undefined,
    timeSignature: undefined,
    notes: [],
    ends: [],
    order: [],
  }
  for (let track = 0; track < result.tracks; track++) {
    if (text(4) !== 'MTrk') {
      throw new Error('Missing track chunk')
    }

    const end = index + 4 + long()
    let tick = 0
    let status = 0
    const open = new Map<string, ReadNote>()
    while (index < end) {
      tick += variable()
      if (bytes[index]! >= 0x80) {
        status = bytes[index++]!
      }

      if (status === 0xff) {
        const type = bytes[index++]!
        const length = variable()
        const data = bytes.subarray(index, index + length)
        if (type === 0x2f) {
          result.ends.push(tick)
        } else if (type === 0x03 && result.name === undefined) {
          result.name = new TextDecoder().decode(data)
        } else if (type === 0x51) {
          result.tempo =
            60_000_000 / ((data[0]! << 16) | (data[1]! << 8) | data[2]!)
        } else if (type === 0x58) {
          result.timeSignature = [data[0]!, 2 ** data[1]!]
        }

        index += length
        continue
      }

      const kind = status & 0xf0
      if (kind === 0xc0 || kind === 0xd0) {
        index += 1
        continue
      }

      const channel = status & 0x0f

      const note = bytes[index++]!
      const velocity = bytes[index++]!
      const key = `${channel}:${note}`
      if (kind === 0x90 && velocity > 0) {
        result.order.push([tick, 'on', note])
        const read = { tick, channel, note, velocity, duration: 0 }
        open.set(key, read)
        result.notes.push(read)
      } else if (kind === 0x80 || kind === 0x90) {
        result.order.push([tick, 'off', note])
        const read = open.get(key)
        if (read) {
          read.duration = tick - read.tick
          open.delete(key)
        }
      }
    }

    index = end
  }

  return result
}
