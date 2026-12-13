import type { Key } from 'ink'

/**
Split keys that reached the app in one read into one key each.

Without the kitty keyboard protocol (tmux, screen, SSH and many terminals),
keys pressed together, or typed while a frame was drawing, can reach stdin
in a single read. Ink splits off escape sequences and control bytes but
hands plain characters over as one string, such as "adg" for two pads hit together, which
matches no key. Each character here becomes its own key, with Shift set for
a capital letter as Ink would set it for that letter alone.
*/
export const splitInput = (
  input: string,
  key: Key
): Array<[input: string, key: Key]> => {
  const characters = [...input]
  if (
    characters.length < 2 ||
    key.eventType !== undefined ||
    key.ctrl ||
    key.meta ||
    // Escape sequences and control characters are Ink's to parse.
    /\p{Control}/v.test(input)
  ) {
    return [[input, key]]
  }

  return characters.map((character) => [
    character,
    {
      ...key,
      shift: character !== character.toLowerCase(),
    },
  ])
}
