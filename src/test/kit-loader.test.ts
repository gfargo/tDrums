import { EventEmitter } from 'node:events'
import test from 'ava'
import { createWorkerKitLoader, type KitWorker } from '../drums/kit-loader.js'
import { KITS } from '../drums/kits.js'
import { cachedKitSounds } from '../drums/sounds.js'

// Kit sounds are cached for the whole process, so these run one at a time
// and each uses kits the other doesn't.

const fakeWorker = () => {
  const events = new EventEmitter()
  const posted: string[] = []
  const worker: KitWorker = {
    postMessage(name: string) {
      posted.push(name)
    },
    on(event: string, listener: (...arguments_: any[]) => void) {
      events.on(event, listener)
    },
    unref() {
      // Nothing to release.
    },
    terminate() {
      events.emit('exit')
    },
  }
  return { worker, events, posted }
}

test.serial(
  'a broken worker makes waited-for kits one at a time, later',
  async (t) => {
    const [first, second, warmed] = [KITS[0]!, KITS[1]!, KITS[2]!]
    const { worker, events, posted } = fakeWorker()
    const loader = createWorkerKitLoader({ startWorker: () => worker })

    const one = loader.load(first)
    const two = loader.load(second)
    loader.warm([warmed])
    t.deepEqual(posted, [first.name, second.name, warmed.name])

    events.emit('error', new Error('worker died'))
    // Nothing is made on the spot.
    t.is(cachedKitSounds(first.name), undefined)
    t.is(cachedKitSounds(second.name), undefined)

    const made = await one
    t.is(made.name, first.name)
    // The second waits for its own turn.
    t.is(cachedKitSounds(second.name), undefined)
    const next = await two
    t.is(next.name, second.name)

    await new Promise((resolve) => {
      setTimeout(resolve, 20)
    })
    t.is(
      cachedKitSounds(warmed.name),
      undefined,
      'warmed kits wait until picked'
    )
    loader.close()
  }
)

test.serial(
  'without a worker, warming does nothing and loading still works',
  async (t) => {
    const kit = KITS[3]!
    const loader = createWorkerKitLoader({
      startWorker() {
        throw new Error('no threads here')
      },
    })

    loader.warm(KITS.slice(3))
    t.is(cachedKitSounds(kit.name), undefined)
    const loading = loader.load(kit)
    t.is(cachedKitSounds(kit.name), undefined)
    const made = await loading
    t.is(made.name, kit.name)
    loader.close()
  }
)
