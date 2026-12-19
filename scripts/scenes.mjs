/**
 The readme's screenshots, taken by tsoundkit-shots (yarn screenshots).
 Each scene: name (name.svg, or name.gif filmed frame by frame), size
 [columns, rows], args, keys ('a', 'S-a', '+a'/'-a' held with kitty, 250 ms,
 'frame:N'), and wait, start, kitty, files, sound, trim, title. See
 tSoundKit's readme for the whole list.
 */
export const APP = 'tdrums'

// Frames for a GIF while the beat plays: `count` frames, `ms` apart.
const film = (count, ms) =>
  Array.from({ length: count }, () => [`frame:${ms}`, ms]).flat()

export const SCENES = [
  {
    name: 'tdrums-steps.gif',
    size: [92, 18],
    kitty: true,
    args: ['--kit', 'Boom', '--pattern', '5', '--view', 'steps'],
    keys: [
      'Space',
      ...film(16, 140),
      // Snare hits on the second and fourth beats.
      'Down',
      ...['Right', 'Right', 'Right', 'Right', '.'].flatMap((key) => [
        key,
        'frame:140',
        80,
      ]),
      ...film(8, 140),
      ...[
        'Right',
        'Right',
        'Right',
        'Right',
        'Right',
        'Right',
        'Right',
        'Right',
        '.',
      ].flatMap((key) => [key, 'frame:140', 80]),
      ...film(20, 140),
    ],
  },
  {
    name: 'tdrums-pads.gif',
    size: [80, 18],
    kitty: true,
    args: ['--kit', 'Studio', '--pattern', '2', '--view', 'pads'],
    keys: [
      'Space',
      ...film(10, 140),
      ...['z', 'c', 'x', 'c', 'r', 'z', 'x', 'S-r'].flatMap((key) => [
        `+${key}`,
        'frame:140',
        140,
        `-${key}`,
        ...film(2, 140),
      ]),
      ...film(10, 140),
    ],
  },
  {
    name: 'tdrums-pads',
    size: [80, 18],
    kitty: true,
    args: ['--kit', 'Studio', '--pattern', '2', '--view', 'pads'],
    keys: ['Space', 1200, '+z', '+c', '+S-r'],
    wait: 120,
  },
  {
    name: 'tdrums-steps',
    size: [92, 18],
    kitty: true,
    args: ['--kit', 'Boom', '--pattern', '5', '--view', 'steps'],
    keys: ['Space', 1700],
    wait: 0,
  },
  {
    // Recording on an empty pattern, with the last hit taken back.
    name: 'tdrums-recording',
    size: [80, 18],
    kitty: true,
    args: [
      '--kit',
      'Dusty',
      '--pattern',
      '8',
      '--view',
      'steps',
      '--count-in',
      '0',
      '--tempo',
      '96',
    ],
    keys: [
      'Enter',
      'z',
      310,
      'c',
      310,
      'x',
      310,
      'c',
      310,
      'z',
      310,
      'x',
      310,
      'c',
      310,
      'x',
      310,
      'Backspace',
    ],
    wait: 150,
  },
  {
    // The kick tuned down.
    name: 'tdrums-sounds',
    size: [82, 18],
    kitty: true,
    args: ['--kit', 'Circuit', '--view', 'sounds'],
    keys: ['Right', 'Right', 'S-,', ',', ',', 'Left', 'Left', ',', ','],
    wait: 200,
  },
  {
    name: 'tdrums-help',
    size: [96, 28],
    kitty: true,
    args: [],
    keys: ['z', 'S-/'],
    wait: 300,
  },
]
