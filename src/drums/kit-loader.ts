import { Worker } from 'node:worker_threads'
import { findKit, type Kit } from './kits.js'
import {
  cachedKitSounds,
  kitSounds,
  storeKitSounds,
  type SoundSet,
} from './sounds.js'

export type KitLoader = {
  /**
  Sounds for a kit, from the cache or synthesized in the background.
  */
  load(kit: Kit): Promise<SoundSet>
  /**
  Start synthesizing kits nobody asked for yet, so switching is instant.
  */
  warm(kits: readonly Kit[]): void
  close(): void
}

/**
Synthesizes on the calling thread. Fine for tests and exports.
*/
export const inlineKitLoader: KitLoader = {
  async load(kit) {
    return kitSounds(kit)
  },
  warm() {
    // Nothing to prepare: kits are made when asked for.
  },
  close() {
    // Nothing to stop.
  },
}

/**
Synthesizes on a worker thread, falling back to the calling thread if the
worker can't start.
*/
export const createWorkerKitLoader = (): KitLoader => {
  let worker: Worker | undefined
  let broken = false
  const pending = new Map<string, Array<(set: SoundSet) => void>>()

  const fallback = (name: string) => {
    const waiting = pending.get(name) ?? []
    pending.delete(name)
    const kit = findKit(name)
    if (!kit) {
      return
    }

    const set = kitSounds(kit)
    for (const resolve of waiting) {
      resolve(set)
    }
  }

  const fail = () => {
    broken = true
    worker = undefined
    // Deleting the entry being visited is safe while iterating a Map.
    for (const name of pending.keys()) {
      fallback(name)
    }
  }

  const ensureWorker = (): Worker | undefined => {
    if (worker !== undefined || broken) {
      return worker
    }

    try {
      worker = new Worker(new URL('kit-worker.js', import.meta.url))
    } catch {
      broken = true
      return undefined
    }

    // Don't keep the process alive just for this.
    worker.unref()
    worker.on(
      'message',
      (message: {
        name: string
        sounds?: SoundSet['sounds']
        error?: string
      }) => {
        if (!message.sounds) {
          fallback(message.name)
          return
        }

        const set = storeKitSounds({
          name: message.name,
          sounds: message.sounds,
        })
        const waiting = pending.get(message.name) ?? []
        pending.delete(message.name)
        for (const resolve of waiting) {
          resolve(set)
        }
      }
    )
    worker.on('error', fail)
    worker.on('exit', () => {
      if (pending.size > 0) {
        fail()
      } else {
        worker = undefined
      }
    })
    return worker
  }

  const request = (kit: Kit, resolve?: (set: SoundSet) => void) => {
    const waiting = pending.get(kit.name)
    if (waiting) {
      if (resolve) {
        waiting.push(resolve)
      }

      return
    }

    pending.set(kit.name, resolve ? [resolve] : [])
    const thread = ensureWorker()
    if (thread) {
      thread.postMessage(kit.name)
    } else {
      fallback(kit.name)
    }
  }

  return {
    async load(kit) {
      const cached = cachedKitSounds(kit.name)
      if (cached) {
        return cached
      }

      return new Promise((resolve) => {
        request(kit, resolve)
      })
    },
    warm(kits) {
      for (const kit of kits) {
        if (!cachedKitSounds(kit.name)) {
          request(kit)
        }
      }
    },
    close() {
      void worker?.terminate()
      worker = undefined
    },
  }
}
