import { EventEmitter } from 'node:events'
import test from 'ava'
import {
  createWorkerKitLoader,
  type KitLoader,
  type KitWorker,
  preloadStartKit,
} from '../drums/kit-loader.js'
import { KITS } from '../drums/kits.js'
import { cachedKitSounds, type SoundSet } from '../drums/sounds.js'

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

test('the start kit is asked for up front, unless nothing would wait for it', (t) => {
  const asked: string[] = []
  // Never made: only what was asked for matters here.
  const making = new Promise<SoundSet>(() => {
    // Left waiting.
  })
  const loader: KitLoader = {
    async load(kit) {
      asked.push(kit.name)
      return making
    },
    warm() {
      // Not used here.
    },
    close() {
      // Not used here.
    },
  }
  const kit = KITS[1]!.name
  t.truthy(preloadStartKit(loader, kit, { samples: false }))
  // A kit tDrums doesn't know starts on the first one, as the machine does.
  t.truthy(preloadStartKit(loader, 'nope', { samples: false, output: 'sox' }))
  t.deepEqual(asked, [kit, KITS[0]!.name])

  t.is(preloadStartKit(loader, kit, { samples: true }), undefined)
  t.is(
    preloadStartKit(loader, kit, { samples: false, output: 'none' }),
    undefined
  )
  t.is(
    preloadStartKit(loader, kit, { samples: false, output: 'off' }),
    undefined
  )
  t.is(asked.length, 2)
})
