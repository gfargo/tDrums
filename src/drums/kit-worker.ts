import { parentPort } from 'node:worker_threads'
import { findKit } from './kits.js'
import { kitSounds } from './sounds.js'

/*
Synthesizes kits off the main thread, so switching kits never stalls the
audio. Receives a kit name, answers with its sounds.
*/
parentPort?.on('message', (name: string) => {
  const kit = findKit(name)
  if (!kit) {
    parentPort?.postMessage({ name, error: `Unknown kit ${name}` })
    return
  }

  const set = kitSounds(kit)
  // Copies, so this worker's cache keeps its own buffers.
  const sounds = Object.fromEntries(
    Object.entries(set.sounds).map(([id, sound]) => [
      id,
      Float32Array.from(sound),
    ])
  )
  parentPort?.postMessage(
    { name: set.name, sounds },
    Object.values(sounds).map((sound) => sound.buffer)
  )
})
