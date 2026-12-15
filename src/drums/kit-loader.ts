import { Worker } from 'node:worker_threads'
import { findKit, KITS, type Kit } from './kits.js'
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
The parts of a worker thread the loader uses, so tests can stand one in.
*/
export type KitWorker = {
  postMessage(name: string): void
  on(event: 'message', listener: (message: KitWorkerMessage) => void): void
  on(event: 'error', listener: (error: Error) => void): void
  on(event: 'exit', listener: () => void): void
  unref(): void
  terminate(): unknown
}

type KitWorkerMessage = {
  name: string
  sounds?: SoundSet['sounds']
  error?: string
}

const startKitWorker = (): KitWorker =>
  new Worker(new URL('kit-worker.js', import.meta.url))

/**
Synthesizes on a worker thread, falling back to the calling thread if the
worker can't start or stops. On that thread kits are made one at a time,
each on its own timer tick, and only when someone is waiting for them, so
the audio never stalls on a pile of kits made at once.
*/
export const createWorkerKitLoader = ({
  startWorker = startKitWorker,
}: { startWorker?: () => KitWorker } = {}): KitLoader => {
  let worker: KitWorker | undefined
  let broken = false
  let closed = false
  let timer: NodeJS.Timeout | undefined
  const pending = new Map<string, Array<(set: SoundSet) => void>>()

  const resolveAll = (set: SoundSet) => {
    const waiting = pending.get(set.name) ?? []
    pending.delete(set.name)
    for (const resolve of waiting) {
      resolve(set)
    }
  }

  // Make the next kit someone is waiting for, then come back for the rest.
  const synthesizeNext = () => {
    timer = undefined
    if (closed) {
      return
    }

    for (const [name, waiting] of pending) {
      if (waiting.length === 0) {
        // Only warmed: it gets made if it's ever picked.
        pending.delete(name)
        continue
      }

      const kit = findKit(name)
      if (kit) {
        resolveAll(kitSounds(kit))
      } else {
        pending.delete(name)
      }

      break
    }

    if (pending.size > 0) {
      scheduleFallback()
    }
  }

  const scheduleFallback = () => {
    timer ??= setTimeout(synthesizeNext, 0)
  }

  const fail = () => {
    broken = true
    worker = undefined
    scheduleFallback()
  }

  const ensureWorker = (): KitWorker | undefined => {
    if (worker !== undefined || broken) {
      return worker
    }

    try {
      worker = startWorker()
    } catch {
      broken = true
      return undefined
    }

    // Don't keep the process alive just for this.
    worker.unref()
    worker.on('message', (message) => {
      if (message.sounds) {
        resolveAll(
          storeKitSounds({ name: message.name, sounds: message.sounds })
        )
      } else {
        // Not a kit tDrums knows, so nobody can make it.
        pending.delete(message.name)
      }
    })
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

    const thread = ensureWorker()
    if (!thread && !resolve) {
      // No worker to warm it on: leave it until it's picked.
      return
    }

    pending.set(kit.name, resolve ? [resolve] : [])
    if (thread) {
      thread.postMessage(kit.name)
    } else {
      scheduleFallback()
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
      closed = true
      clearTimeout(timer)
      void worker?.terminate()
      worker = undefined
    },
  }
}

/**
Start making the kit tDrums opens with, the bank's or the first, so it can
be made while the sound output gets ready rather than after. Nothing is
made for your own samples, or with no sound, where nothing is waited for.
*/
export const preloadStartKit = (
  loader: KitLoader,
  kitName: string,
  { samples, output }: { samples: boolean; output?: string }
): Promise<SoundSet> | undefined =>
  samples || output === 'none' || output === 'off'
    ? undefined
    : loader.load(findKit(kitName) ?? KITS[0]!)
