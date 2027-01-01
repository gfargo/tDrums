# tDrums 🥁

[![npm](https://img.shields.io/npm/v/@gfargo/tdrums)](https://www.npmjs.com/package/@gfargo/tdrums)
[![Node.js 22+](https://img.shields.io/badge/node-%3E%3D22-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Built with Ink](https://img.shields.io/badge/built%20with-Ink-7c3aed)](https://github.com/vadimdemedes/ink)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A drum machine for your terminal, built with TypeScript, React and [Ink](https://github.com/vadimdemedes/ink).

Play twelve pads on your keyboard, program patterns on a step grid, record loops as you play, and shape each sound. Every sound is synthesized by tDrums itself, so there are no samples to download.

![tDrums playing a two-bar trap pattern on the step grid, then adding snare hits](media/tdrums-steps.gif)

- **Twelve pads** on the left of your keyboard, with accents, hi-hat choke and note repeat
- **MIDI pads and keyboards**: plug one in and play, recorded as hard as you hit, with the buttons working the pattern
- **A step sequencer** with eight saved patterns, 8 to 64 steps, ghost notes, swing and tap tempo
- **Song mode** that chains patterns into an arrangement, plays it and exports it
- **Loop recording** that lines your hits up with what you heard, and undoes a whole take at once
- **Four synthesized kits**, or your own WAV samples matched to pads by name, or a sample set you cut in [tSampler](https://github.com/gfargo/tSampler)
- **Tight timing** from a built-in mixer that streams to one audio player
- **WAV and MIDI export**, from inside the app or the command line
- **Plays in time with tPiano, tBand, tBass, tSynth and tFx** with `--sync`

## Install

tDrums needs Node.js 22 or newer.

```bash
npx @gfargo/tdrums
# or
npm install --global @gfargo/tdrums
tdrums
```

For the tightest timing, install [SoX](https://sourceforge.net/projects/sox/) (`brew install sox`, `apt install sox` or `winget install sox`). See [Sound](#sound).

When a newer version is out, tDrums says so once a day and prints the command that updates it when you quit. It never updates by itself. `TSOUNDKIT_UPDATES=off` turns this off, and `npx @gfargo/tmusic update off` does it for good, in every app.

## Playing

The pads sit on the left of your keyboard, laid out like a pad controller:

```text
 Q Rim      W Cowbell   E Ride      R Crash
 A Clap     S Low tom   D Mid tom   F High tom
 Z Kick     X Snare     C Hat       V Open hat
```

Hold `Shift` while you hit a pad for an accent.

On an AZERTY keyboard, set `"padKeys": "azerty"` in your [settings file](#settings) and the pads stay in the same places. `padKeys` can also be 12 keys of your own, one for each pad in this order: kick, snare, clap, rim, hat, open hat, low tom, mid tom, high tom, crash, ride, cowbell. tDrums turns down keys that already do something else, so on QWERTZ, Dvorak or Colemak, where the pads' places type keys tDrums uses, those layouts aren't offered yet.

![The Pads screen lighting up as a pattern plays and pads are hit on top](media/tdrums-pads.gif)

| Keys                        | What they do                                                                       |
| --------------------------- | ---------------------------------------------------------------------------------- |
| `Space`                     | Play or stop the pattern                                                           |
| `Enter`                     | Record what you play into the pattern, quantized to the grid                       |
| `I`                         | Count-in before recording on or off                                                |
| `1`–`8` / `Shift+1`–`8`     | Switch pattern when this one ends / copy this pattern                              |
| `-` `=` (`Shift`: ±5) / `0` | Tempo down, up / tap tempo                                                         |
| `G`                         | Swing                                                                              |
| `B`                         | Metronome click                                                                    |
| `N`                         | Note repeat: hold a pad while playing to roll it                                   |
| `[` `]`                     | Previous / next kit                                                                |
| `` ` ``                     | Load a sample set from tSampler onto the pads                                      |
| `J` / `Shift+J`             | Add this pattern to the song / take the last one off                               |
| `K` / `Shift+K`             | Play the song instead of one pattern, or back / clear song (press `Shift+K` twice) |
| `Tab` / `Shift+Tab`         | Switch between the Pads, Steps and Sounds screens                                  |
| Arrows                      | Move the cursor (`Shift`: four steps at a time); `←` `→` on Pads go to Steps       |
| `.`                         | Add a hit on the step under the cursor, or take it out (on Pads: go to Steps too)  |
| `,`                         | Make that hit an accent, then a ghost note, then off                               |
| `;` / `'` (`Shift`: back)   | A step's chance (100, 75, 50, 25 %) / ratchet (1 to 4 hits)                        |
| `L` / `Shift+L`             | Longer / shorter pattern (8 to 64 steps; stops at each end)                        |
| `<` / `>`                   | Shift the row a step earlier / later (Steps screen)                                |
| `\|`                        | End the row on the cursor; again for the whole pattern                             |
| `Shift+P` / `P`             | Copy the row / paste it onto the row under the cursor                              |
| `H` / `Shift+H`             | Spread one more / one fewer hit evenly over the row                                |
| `M` / `\`                   | Mute the row / clear the row (the whole pattern in Pads), on a second press        |
| `U` / `Y`                   | Undo / redo, saying what (a whole recording take at a time)                        |
| `Backspace`                 | Take back the last recorded hit, one hit at a time, or bring back a clear          |
| `Ctrl+Y`                    | Bring back the hits `Backspace` took back, newest first, or clear again            |
| `9`                         | Export the pattern (the song in song mode) as WAV and MIDI                         |
| `?` (or `/`)                | Show or hide the help (`↑` `↓` or `Page Up` / `Page Down`: its pages)              |
| `Esc`                       | Silence everything and hide messages, or close the help                            |
| `Ctrl+Z`                    | Suspend to the shell (`fg` brings it back)                                         |
| `Ctrl+C`                    | Quit (your patterns are saved)                                                     |

tDrums takes the keys it has in common with [tPiano](https://github.com/gfargo/tPiano), [tBand](https://github.com/gfargo/tBand), [tBass](https://github.com/gfargo/tBass), [tSynth](https://github.com/gfargo/tSynth) and [tSampler](https://github.com/gfargo/tSampler) from one key map in [tSoundKit](https://github.com/gfargo/tSoundKit). `Space`, `Enter`, `Backspace` (take back), `\` (clear), `?`, `Esc` and `Ctrl+Z` are on the same keys in all of them. `Ctrl+Y` (bring back) is too, except in tSynth, and so are `-` `=` and `0` (tap tempo), except in tSampler, which has no tempo. `9` exports here as in tPiano, tBass and tSynth; tBand saves MIDI from its Song screen instead. A few keys differ here: `/` works beside `?`, as in tPiano, tBass and tSynth; and the click stays on `B`, because `5` picks pattern 5. `` ` `` opens the sample sets here as in tPiano and tBass, with the same picker.

### MIDI pads and keyboards

The [MIDI guide](https://music.griffen.codes/docs/tdrums/midi) has every control in tables, and [what a Launchkey MK3 does](https://music.griffen.codes/docs/midi/launchkey-mk3). To get your controller's pads and knobs supported, [request it](https://music.griffen.codes/midi#request).

Plug in a MIDI pad controller, drum kit or keyboard, before or after you start tDrums, and play: the header names it (`midi: MPD218`). Each pad plays from its [General MIDI](https://en.wikipedia.org/wiki/General_MIDI#Percussion) drum note, the same ones `tdrums export` writes, and from the ones General MIDI has beside it, on any channel:

| Pad      | MIDI notes | Pad      | MIDI notes         |
| -------- | ---------- | -------- | ------------------ |
| Kick     | **36**, 35 | Low tom  | **45**, 41, 43     |
| Snare    | **38**, 40 | Mid tom  | **47**, 48         |
| Clap     | **39**     | High tom | **50**             |
| Rim      | **37**     | Crash    | **49**, 52, 55, 57 |
| Hat      | **42**, 44 | Ride     | **51**, 53, 59     |
| Open hat | **46**     | Cowbell  | **56**             |

All 16 pads of a controller that sends notes 36 to 51 play something. Other notes play nothing, and tDrums says so the first time. On a keyboard the drums are low down, so use its octave buttons if you can't reach them.

How hard you hit picks one of tDrums's three levels: a ghost note up to velocity 30, a normal hit up to 100, and an accent above. The hits do what the pad keys do: they choke the hats, go into the pattern while you record, come back out with `Backspace`, and roll with note repeat for as long as you hold the pad. They play behind the help too. The sustain pedal and the pitch wheel do nothing. The first fader is how loud tDrums plays, knob 1 how bright and knob 8 how loud; in a jam each app has a fader of its own, in the order they were started.

On a controller tDrums knows by name, such as a Launchkey, the buttons work the pattern: Play, Stop, Record (as `Enter`) and Loop, which ends the take and lets the pattern play on. Hold Loop to double the pattern, as in tBass: the second half is a copy to change. Hold track right to copy the pattern into the next empty one and go on with the copy. Where it has them, Click turns the click on and off, Undo takes back the last change and holding it clears the pattern, up and down pick the kit, ▶ (scene launch) plays from the top and Stop Solo Mute mutes every pad until you press it again. Hits land on the steps already, so Quantise has nothing to do.

In a jam started by [tMusic](https://github.com/gfargo/tMusic) the pads always play tDrums, and Device Select and Device Lock pick which app the keys and buttons play, or the track buttons on a controller without those. The header says `midi: on tbass` while they play another. Stop twice stops every app. To do the same by hand, start each app with `--sync`: they take turns by themselves, and the pads and tDrums's fader work all the time. `--midi auto:all` plays the keys always too.

Capture MIDI keeps what you just played, though nothing was recording: the hits of the last time round go into the pattern, as one take to undo.

On a Launchkey MK3 the other buttons work inside the app. The track buttons go through the patterns and Up and Down through the kits.

On a Novation Launchkey MK3, the screen says what tDrums is doing and each pad lights up in the color of its kind of drum: the kick red, snare, clap and rim orange, hats yellow, toms green, cymbals cyan and the cowbell purple. The keyboard goes back to normal when the app quits. To leave it alone, such as for a DAW, run `tmusic lights off`, or put `{"midiLights": false}` in the `settings.json` of the `tsoundkit` config folder, beside tDrums's own.

tDrums listens to every MIDI device unless you choose: `--midi mpd` listens only to devices with that in their name, and `--midi off` to none. After a colon you can pick one part of a controller, so its keys can play another app at the same time:

```bash
tdrums --midi auto:pads       # the pads of every device
tpiano --midi launchkey:keys  # in another terminal: the keys of a Launchkey
```

`keys` and `pads` are the parts that play tDrums, and without a part both do, so a plain keyboard plays the drums too. tDrums knows the pads of common controllers, and takes notes on channel 10 as pads on any other. On Windows only one app at a time can open a device, so one controller can't be shared there. Keep the choice as `midi` in the [settings file](#settings). If a device by that name isn't there, tDrums says which ones are, and connects once it's plugged in.

MIDI comes from [`@julusian/midi`](https://github.com/Julusian/node-midi), a native module that npm installs where it can. Where it can't, tDrums plays without MIDI. On Linux it needs ALSA's sequencer (`/dev/snd/seq`; `sudo modprobe snd-seq` if it's missing).

### Screens

- **Pads** shows the twelve pads lighting up as they play, with a strip of the current pattern under them. In windows big enough (about 100×30), each pad also shows its own row of the pattern, with the playhead in reverse video, and a muted pad gets an `M` beside its name.
- **Steps** is the step sequencer: one row per pad, one column per sixteenth note. Steps can be off, ghost notes, normal or accented. To write a beat, move with the arrows to a pad's row and the step you want, and press `.` to add a hit; `.` again takes it out. `,` on a hit makes it an accent, then a ghost note, then takes it out. The message line says what each press did and what the two keys do next. A pattern longer than the window shows a page at a time, following the cursor: the pattern line says which steps are on screen (`steps 17–32 of 64`), and the marks in the grid's corner show the page you're on (`▫▪▫▫`) and, while playing, the page the playhead is on (`▸`). The Pads screen follows the playhead instead.

  Each step can also have a chance and a ratchet. `;` steps the chance through 100, 75, 50 and 25 %, so a step plays every time or only some of the time and the pattern varies from bar to bar. `'` steps the ratchet through 1 to 4 quick hits spread evenly through the step, for rolls without using more steps. `Shift` goes the other way, and either key switches an empty step on. The grid marks them in the step's cell: `▓½` plays half the time, `▓3` plays three quick hits, and `¼2` is both. Narrow grids have one column a step, so they show the ratchet (`3`) over the chance (`½`). Switching a step off clears both, and they're saved with the pattern.

  The step keys (`.` `,` `;` `'`, and `<` `>` `|`) work on the step under the cursor, which only the Steps screen draws, so on the Pads screen they go to the Steps screen first and act there, as `←` `→` do.

  `L` and `Shift+L` change the pattern's length, while it plays too, and stop at 64 and 8 steps rather than going round: a pattern made shorter carries on from the same place in the bar rather than starting over, so it stays on the beat and in step with apps it plays along with.

  Each row can also be shorter than the pattern, so a 12-step hat can run against a 16-step kick. On the Steps screen `|` ends the row under the cursor on the cursor's step: the row plays that many steps, then starts again inside the pattern, and starts over with it at the top of each loop. Steps past a row's end are dimmed and show what the row repeats there, with its empty steps left blank; editing one edits the step it repeats. `|` on the row's last step makes it run the whole pattern again. A short row keeps its length when the pattern gets longer, and is saved with the pattern.

  On the Steps screen `<` and `>` move the row a step earlier or later, wrapping round the end of the row, so a groove can be pushed off the beat without re-entering it. `Shift+P` copies the row and `P` pastes it onto the row under the cursor, in this pattern or another one (a short row repeats to fill a longer pattern). `H` spreads one more hit than the row has as evenly as it can over the row (a Euclidean rhythm: three hits in eight steps is `x..x..x.`), and `Shift+H` one fewer; `P` and `H` work on the chosen pad's row on any screen. Shifting moves each step's chance and ratchet with it and pasting copies them, and the row's own length, while `H` writes plain steps. `U` undoes each of them.

  A clear asks first: `\` (or `Shift+K` for the song) says what it will clear, and a second press within three seconds clears it; any other key calls it off. Once cleared, `Backspace` or `U` brings it back and `Ctrl+Y` clears it again. `U` and `Y` say what they took back or did again.

- **Sounds** lets you change each pad's level, pan, tune and decay. `←` `→` pick the setting and `,` `.` change it (`Shift`: four times as far). Each bar marks the setting's usual value with a tick: a level bar full up to the tick is 100%, and the dotted cells after it are room to boost to 150%. Tune fills out from a centre tick at 0, and pan shows the sound's place either side of the centre.

  The last setting is the pad's sample. On it, `,` `.` step the pad through the WAV files in the folder you started tDrums in, one at a time, and you hear each one as you land on it; the line under the table shows the files around your choice. The first choice is `kit`, the kit's own sound, so `,` back to the start puts it back. The choice is saved with your patterns as the file's path, and exports use it. If the file has gone when tDrums starts, the pad plays the kit's sound, tDrums says so, and the column marks it with `✗` until the file is back. Files over 20 seconds, or that aren't WAV files tDrums can read, are passed over: the strip marks them with `✗` and the message says why. A file is read on a thread of its own, so a long one never holds up the beat: the message says `Pad: reading file.wav…`, the pad keeps its sound until the new one is ready, and `,` `.` pressed again meanwhile step on from where it is going and cancel the read before.

  `` ` `` lists the sample sets you've saved in tSampler, in place of the table, and puts a whole set on the pads at once (see [Sample sets from tSampler](#sample-sets-from-tsampler)).

| Pads                                                        | Steps                                                           |
| ----------------------------------------------------------- | --------------------------------------------------------------- |
| ![The Pads screen with two pads lit](media/tdrums-pads.svg) | ![The Steps screen with a trap pattern](media/tdrums-steps.svg) |

| Recording                                                                                            | Sounds                                                                                 |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| ![Recording a loop on the Dusty kit, with the last snare hit taken back](media/tdrums-recording.svg) | ![The Sounds screen with the kick turned down and tuned down](media/tdrums-sounds.svg) |

The line at the bottom always shows the keys for the screen you're on, and `?` swaps the screen for the full list; while it's open, `↑` `↓` (or `Page Up` `Page Down`) turn its pages and the keys behind it do nothing. The header shows only what is unusual: song mode, the click, note repeat, a swing other than 50 %, the kit, `→ tFx` and its look while tDrums is linked to tFx, `sound: off` when you turned sound off, and anything wrong: `sound: no player` (none is installed, and the message says what to install), `sound: failed` (the player stopped and tDrums gave up on it), `(loose timing)`, or `not saved` while the patterns can't be saved; that goes when the next save works. In narrow windows it leaves out what it has no room for, whole: the tFx link first, then the kit and the rest; the tempo, recording and any problem always stay.

Above the keys, a message says what the last key did, and fades after a few seconds. Something wrong (the sound failing, a save or export failing, or anything that went wrong as tDrums started) is marked `!` and stays until `Esc`; the help lists it after that, and tDrums prints it again when it quits. The step grid draws one column per step and Sounds shows one setting at a time; under 94 columns the sample shows on its own while you pick it. tDrums needs at least 44×18; anything smaller shows a note asking for more room while the beat keeps going.

Set `NO_COLOR` to draw without colors. Hits, the cursor and the chosen setting then show in reverse video instead.

### Recording

Press `Enter` to arm recording. From a stop, tDrums counts you in with a bar of clicks first (the header shows the beats left) and starts recording on the downbeat; press `Enter` again during the count-in to call it off. `I` turns the count-in on or off, and `--count-in 2` makes it two bars. While armed, the header shows a dim `● REC`; while recording it turns red and shows which bar of the take you're on.

`U` undoes a whole take at once. To fix one stray hit, press `Backspace`: it takes back the last recorded hit, then the one before, up to the last 50 hits (`--undo` changes how many; `--undo 0` turns it off). `Ctrl+Y` brings back what `Backspace` took back, the last hit taken first, until you record a new hit. `Y` is still redo for `U`.

Press `?` at any time for the full list of keys. In a small window the list goes on over more pages: `Page Up` and `Page Down` turn them, and the arrows still move the cursor.

![The tDrums help screen, with the keys grouped into Play, Pattern and Screens, and a note on key releases](media/tdrums-help.svg)

### Songs

A song is a chain of patterns played in order, such as `1 1 2 3`, then from the top. Pick a pattern with `1`–`8` and press `J` to add it to the end of the song; `Shift+J` takes the last one off and `Shift+K` clears the song, once you press it a second time (`U` undoes any of them). The song is saved with your patterns, up to 32 of them.

Once there's a song, a strip under the pattern line shows it (beside the screen names in shorter windows). `K` turns song mode on: the header shows `song`, `Space` plays the song from the top, and the strip marks the pattern being heard while the screen follows it. Turned on while a pattern plays, the song starts when that pattern ends. If you take the pattern playing out of the song, it plays to its end unmarked and the song goes on from the top. `K` again, or picking a pattern with `1`–`8`, goes back to looping one pattern. Recording in song mode writes into whichever pattern is playing.

In song mode, `9` exports the whole song as WAV and MIDI. From the command line, `tdrums export song.wav --song` does the same, `--loops` times through.

### Kits

| Kit     | Sound                                                              |
| ------- | ------------------------------------------------------------------ |
| Circuit | Analog drum machine: round kick, snappy snare, tight metal hats    |
| Studio  | Closer to a real kit: tight kick, wide snare, airy cymbals         |
| Dusty   | Lo-fi: crunchy, dark and a little worn, for boom bap and beats     |
| Boom    | Long sub kick and crisp hats, for trap and modern hip hop          |
| Brush   | Soft jazz kit: felt kick, swept snare, quiet ride and toms         |
| Clank   | Industrial: distorted kick, metal-sheet snare, clangs and scrapes  |
| Chip    | 8-bit: blippy kick, noise snare, crunchy hats, like an old console |
| Hand    | Hand percussion: frame-drum kick, claps, shakers, congas and bells |

### Your own samples

Point `--samples` at a folder of WAV files and tDrums uses them in place of the synthesized sounds. Files are matched to pads by name, so `kick.wav`, `bd.wav` or `BassDrum.wav` all land on the kick. Pads without a file keep the kit's own sound. To put one file on one pad instead, pick it on the Sounds screen (see [Screens](#screens)); a pad's own sample wins over `--samples`. Files over 20 seconds keep the kit's sound too, and tDrums says why as it starts. To load the same folder every time, put it in your [settings file](#settings) as `samples`.

| Pad      | File names                                          |
| -------- | --------------------------------------------------- |
| Kick     | `kick`, `bd`, `bassdrum`, `kickdrum`                |
| Snare    | `snare`, `sd`, `snaredrum`                          |
| Clap     | `clap`, `cp`, `handclap`                            |
| Rim      | `rim`, `rimshot`, `rs`, `sidestick`, `stick`        |
| Hat      | `hat`, `hihat`, `closedhat`, `ch`, `hh`             |
| Open hat | `openhat`, `oh`, `openhihat`                        |
| Toms     | `lowtom`, `midtom`, `hightom` (or `lt`, `mt`, `ht`) |
| Crash    | `crash`, `cr`, `cymbal`                             |
| Ride     | `ride`, `rd`                                        |
| Cowbell  | `cowbell`, `cb`, `bell`, `perc`                     |

16-bit, 24-bit, 32-bit and float WAV files at any sample rate work.

### Sample sets from tSampler

[tSampler](https://github.com/gfargo/tSampler) records a take or opens a WAV file and cuts it into slices, such as each hit of a drum loop, and saves them as a set in a folder every tSoundKit app shares. tDrums puts a set on its pads as one-shots: slice 1 on the kick, slice 2 on the snare, and so on in pad order:

| Slice | 1    | 2     | 3    | 4   | 5   | 6        | 7       | 8       | 9        | 10    | 11   | 12      |
| ----- | ---- | ----- | ---- | --- | --- | -------- | ------- | ------- | -------- | ----- | ---- | ------- |
| Pad   | Kick | Snare | Clap | Rim | Hat | Open hat | Low tom | Mid tom | High tom | Crash | Ride | Cowbell |

Press `` ` `` (on any screen) to list your sets on the Sounds screen, in the same picker as tPiano and tBass: each with whether it was saved as hits or as an instrument and how many slices it has, and the line under the list says which pads the marked set fills. Sets of hits come first, newest first. `↑` `↓` pick one, `Enter` loads it and `Esc` (or `` ` `` again) closes the list without changing anything. Moving to a set plays its first slice as it was recorded (up to two seconds, fading out), so you hear it before you load it. A set that can't be heard or loaded is marked in the list with why, and the list stays open for another. While the list is open the pads still play and `Space` still starts and stops the beat.

A set is read on that thread too: the message says `Reading drum-loop…`, the pads keep playing what they have, and picking another set while one loads cancels the first.

Pads past the set's last slice keep the sound they had, and slices past the twelfth are left out; the message says so, such as `Loaded drum-loop onto 8 pads`. A slice that can't go on a pad (over 20 seconds, say) leaves its pad as it was, and the message names it. `U` takes the whole set off again in one step. Each pad's sample is the slice's own file in the set's folder, so the set is saved with your patterns like any pad's sample and is still there next time; `,` `.` on the sample setting change one pad afterwards. If you cut the set again in tSampler and save over it, the pads play the new slices the next time tDrums starts.

The hat and the open hat cut each other off, as on a drum machine, so slices 5 and 6 do too: give the hat a short slice and the open hat a long one, or move the slice you want ringing to another pad.

To start with a set on the pads, name it with `--slices`, such as `tdrums --slices drum-loop` (any case works, and `"Drum Loop"` finds `drum-loop`). That loads it as `` ` `` does, so `U` undoes it and it's saved. With `tdrums export`, `--slices` puts the set on the pads for that file only and leaves your saved patterns as they were. A name that isn't a set lists the sets there are.

Sets are kept in `~/.config/tsoundkit/slices` on Linux, `~/Library/Application Support/tsoundkit/slices` on macOS and `%APPDATA%\tsoundkit\slices` on Windows, or wherever `TSOUNDKIT_SLICES_DIR` points (an absolute path), as in tSampler.

## Options

```text
--kit, -k        Kit to start with: Circuit, Studio, Dusty, Boom, Brush, Clank, Chip, Hand
--tempo, -t      Tempo in BPM
--pattern, -p    Pattern to start on, 1-8
--view           Screen to start on: pads, steps or sounds
--samples        A folder of your own WAV files
--slices         A sample set saved by tSampler, by name, to put on the pads
--bank           Where patterns are saved
--output         Sound output to use: pacat, aplay, sox, ffplay, afplay, ..., or none
--stream         Custom command that plays raw audio from stdin
--player         Custom command that plays a .wav file
--latency        Output latency in seconds, 0-2, to line up recorded hits
--count-in       Bars of clicks before recording starts, 0-2 (default 1)
--undo           Recorded hits Backspace can take back, 0-1000 (default 50)
--sync           Play in time with tPiano, tBand, tBass or tSynth running with --sync in another terminal
--midi           MIDI pads or keyboards to play from: auto (default), off or part of a device's name; add :pads or :keys for only that part, as in auto:pads; auto:pads+active adds the keys while it's the app picked in a jam
--calibrate      Measure the output latency first, by tapping along to a click; Enter saves it, Esc skips
--no-fx          Don't send to tFx (sends only while tFx is running)
--loops          With export: how many times to play the pattern or song, 1-256 (default 1)
--song           With export: write the song instead of the current pattern
--force          With export: replace the file if it already exists
--loop-ready     With export: end a .wav exactly on the loop, so it loops cleanly
```

Your eight patterns, tempo, kit and sound settings (each pad's sample included) are saved to `bank.json` in your config folder (`~/.config/tdrums` on Linux, `~/Library/Application Support/tdrums` on macOS, `%APPDATA%\tdrums` on Windows) whenever you change them. If the file can't be read as a bank, tDrums keeps a copy of it beside the original (`bank.broken-…json`), says so, and starts with the starter patterns (in a narrow window the message is shortened to "Couldn't read the patterns"). A bank saved by a newer tDrums is never opened or saved over: tDrums says so and stops, so update it or pick another file with `--bank`.

### Settings

To skip typing the same flags every time, put them in `settings.json` in the same folder:

| Platform | File                                                 |
| -------- | ---------------------------------------------------- |
| Linux    | `~/.config/tdrums/settings.json`                     |
| macOS    | `~/Library/Application Support/tdrums/settings.json` |
| Windows  | `%APPDATA%\tdrums\settings.json`                     |

If `XDG_CONFIG_HOME` is set, the folder is `$XDG_CONFIG_HOME/tdrums` on any platform.

```json
{
  "output": "sox",
  "latency": 0.062,
  "countIn": 2,
  "view": "steps",
  "samples": "~/drums"
}
```

| Key            | Same as      | Value                                                                                                                                                                                 |
| -------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `output`       | `--output`   | A player name, or `none`                                                                                                                                                              |
| `stream`       | `--stream`   | A command that plays raw audio from stdin                                                                                                                                             |
| `player`       | `--player`   | A command that plays a .wav file                                                                                                                                                      |
| `latency`      | `--latency`  | Output latency in seconds, 0 to 2                                                                                                                                                     |
| `playerBuffer` |              | Makes the sound player's buffer bigger, 1 to 4 times (1 unless set): `2` doubles it, and the delay it adds, for fewer dropouts on a slow or busy machine; ffplay has no buffer to set |
| `keys`         |              | Your own keys for the shared actions, such as `{"record": "Ctrl+R"}` (see [Moving the keys](#moving-the-keys))                                                                        |
| `countIn`      | `--count-in` | Bars of clicks before recording, 0 to 2                                                                                                                                               |
| `undo`         | `--undo`     | Recorded hits `Backspace` can take back, 0 to 1000                                                                                                                                    |
| `view`         | `--view`     | Screen to start on: `pads`, `steps` or `sounds`                                                                                                                                       |
| `padKeys`      |              | The pad keys: `qwerty`, `azerty`, or 12 keys in pad order (see [Playing](#playing))                                                                                                   |
| `theme`        | `auto`       | `light` for a white or pale terminal background, `dark` for tDrums's usual colours; `auto` asks the terminal                                                                          |
| `samples`      | `--samples`  | A folder of your own WAV files                                                                                                                                                        |
| `clickVolume`  |              | How loud the metronome clicks, 0 to 1 (0.5 unless set); the count-in is a little louder                                                                                               |
| `flash`        | `0.09`       | Seconds a pad stays lit after a hit, 0.02 to 0.5                                                                                                                                      |
| `maxFps`       | `30`         | Most screen updates a second, 5 to 60; lower it for a slow terminal or remote link                                                                                                    |
| `exportFolder` |              | Where the `9` key and `tdrums export` with no file name save (the current folder unless set)                                                                                          |
| `midi`         | `--midi`     | The MIDI devices to play from: `auto` (unless set), `off`, part of a name, or one part of a device, as in `auto:pads` (see [MIDI pads and keyboards](#midi-pads-and-keyboards))       |
| `loopReady`    | `false`      | WAV exports end exactly on the loop, so they loop cleanly (see [Exporting](#exporting))                                                                                               |
| `tempo`        |              | The tempo a new bank starts at, 30 to 300                                                                                                                                             |
| `swing`        |              | The swing a new bank starts with, 50 to 75                                                                                                                                            |
| `kit`          |              | The kit a new bank starts with: `Circuit`, `Studio`, `Dusty`, `Boom`, `Brush`, `Clank`, `Chip` or `Hand`                                                                              |
| `length`       |              | Steps in a new bank's empty pattern: 8, 12, 16, 24, 32, 48 or 64                                                                                                                      |

Every key is optional, and a flag typed on the command line wins over the file. `tdrums --calibrate` writes `latency` for you (see [Sound](#sound)) and leaves the rest of the file as it was (a settings file that can't be read is kept beside the original as `settings.broken-…json` first). tPiano and tBand read the same `output`, `stream`, `player`, `latency`, `playerBuffer`, `keys` and `midi` settings from their own folders. In `samples` and `exportFolder`, `~` is your home folder, and a relative folder starts from the settings file's folder (for `exportFolder` too, so it means the same wherever you start tDrums). `tempo`, `swing`, `kit` and `length` only set how a new bank starts (the first run, or a new file with `--bank`), and `length` only its empty pattern, as the starter patterns keep their own; a bank you already have remembers its own, and `--tempo` and `--kit` still win. If a value isn't right, or a key isn't one of these (a typo such as `count-in` for `countIn`), tDrums says so when it starts and uses its default for that one. A `samples` folder that can't be read, or has no matching files, is reported the same way as with `--samples`, and the kit plays.

#### Moving the keys

`keys` in the settings file moves the keys that tDrums shares with tPiano, tBand, tBass, tSynth and tSampler. Each action takes one key or a list of keys:

```json
{ "keys": { "record": "Ctrl+R", "playStop": ["Space", "p"], "help": "h" } }
```

The actions are `playStop`, `record`, `takeBackNote` (`Backspace`), `bringBack`, `clear`, `tempoDown`, `tempoUp`, `tapTempo`, `click`, `exportMidi`, `sampleSets`, `help` and `silence`. A key is a letter, digit or symbol, or `Enter`, `Space`, `Esc`, `Tab`, `Backspace`, `Delete` or an arrow, with `Ctrl+`, `Alt+` or `Shift+` in front if you like. What can't be bound:

- `quit` and `suspend` stay on `Ctrl+C` and `Ctrl+Z`, and no other action can take those keys.
- F1 to F12, Home, End, Insert, Page Up and Page Down. A terminal can't tell the first four apart, and the last two turn the help's pages.
- `tempoDown` and `tempoUp` can't be on a key that needs `Shift`, as `Shift` with those keys changes the tempo by 5.
- A key that another action or a pad already uses. tDrums says which, when it starts, and the action keeps its own key.
- Actions tDrums doesn't have (`takeBackLayer`, `quantize`, `snapLoop`) and names that aren't actions.

The footer and the help show the keys as you set them; `tdrums --help` lists them too.

### Exporting

```bash
tdrums export beat.wav              # render the current pattern
tdrums export beat.wav --loops 4    # play it four times
tdrums export beat.mid              # a General MIDI drum track for your DAW
tdrums export song.wav --song       # the whole song, pattern after pattern
tdrums export loop.wav --loop-ready # ends on the beat, ready to loop in a sampler
```

Steps with a chance under 100 % are decided the same way on every export, so exporting a pattern twice gives the same files, and the WAV and MIDI files of one export agree; each loop of `--loops` decides afresh. Ratchets are written as their quick hits. A WAV file normally runs on past the last step until the last hits fade; with `--loop-ready` (or `"loopReady": true` in the settings file) it ends exactly where the loop does, and those last hits ring on over its start instead, as they would when the beat comes round again, so it loops without a gap or a click. Exported files are named by your local date and time, such as `tdrums-pattern-1-20261214-213005.wav`. A pad with its own sample exports with that sample; if the file is gone, the export uses the kit's sound and says so.

`tdrums export` with no file name writes a `.wav` named for the pattern and the time into the `exportFolder` setting's folder (made if it isn't there), or the folder you're in when the setting isn't set; a file name you type always wins, and a relative one starts from the folder you're in.

Export writes `.wav` or `.mid` files only, and won't replace a file that's already there unless you add `--force`. `--loops` goes up to 256, and a WAV file can last at most 20 minutes, as it's built in memory; a longer export says so and writes nothing (a `.mid` file has no such limit). `9` inside tDrums writes both files next to where you started it (or in the `exportFolder` setting's folder), with a new name each time, and never over a file that's there (if one turns up first, it says so and saves nothing); the beat and the screen carry on while it does, and the message line shows the progress (`Writing beat.wav… 40%`) until it's done. A file is written whole or not at all, so a crash never leaves half a WAV.

### Playing with tPiano, tBand, tBass and tSynth

Start tDrums with `--sync`, and [tPiano](https://github.com/gfargo/tPiano), [tBand](https://github.com/gfargo/tBand), [tBass](https://github.com/gfargo/tBass), [tSynth](https://github.com/gfargo/tSynth) or [tFx](https://github.com/gfargo/tFx) with `--sync` in another terminal, and they play on one beat:

```bash
tdrums --sync     # in one terminal
tpiano --sync     # in another
```

The first app you start leads and the others follow its tempo. Pressing `Space` waits for the next bar of the shared beat, so your pattern (and any count-in before a recording) starts on a bar line with the others. Until then the header counts down the beats, such as "starts on the next bar, in 3 beats" (shorter in a narrow window), where it would say "▶ playing". A tempo change in any app, from `-`, `=` or tap tempo, reaches all of them, and tDrums keeps every bar on the shared beat while it plays. When the leading app quits, another takes over at the same tempo.

The line at the bottom shows how it stands, such as `sync: leading (tpiano, tband)` or `sync: following tband` (shorter when the window is narrow, and `sync: out of time` when tDrums can't keep to the others' tempo), whenever there's no other message. If tDrums can't reach the other apps, it says so and plays on its own. The apps link on the same computer, for the same user.

You can play two of them: start tDrums again in another terminal and it is `tDrums 2`, on its screen, in the other apps and in tFx, and keeps its own patterns, in `bank-2.json`. With `--bank` it plays the file you name, so give each its own. Each takes the lowest free number as it starts, so the one you start first is always plain tDrums.

### Playing through tFx

[tFx](https://github.com/gfargo/tFx) is one reverb and echo for all the apps. Run it in another terminal and tDrums' sound goes through it:

```bash
npx @gfargo/tfx   # in one terminal
tdrums            # in another
```

tDrums sends tFx a copy of what it plays while tFx is running, and your beat comes back with the reverb and echo on it. The metronome and count-in clicks stay out of it: you hear them dry. The header shows `→ tFx` and the look while the link is up. When tFx isn't running nothing changes: tDrums plays as it always did and looks for tFx again every couple of seconds. `--no-fx` turns sending off.

With `--output none` tDrums plays nothing itself, but while `--fx` is on (the default) it still sends everything to tFx, so tFx is the only thing you hear. With `--no-fx` and `--output none` there is no sound at all.

## Key releases and your terminal

Terminals traditionally only report that a key was pressed, never that it was let go. tDrums uses the [kitty keyboard protocol](https://sw.kovidgoyal.net/kitty/keyboard-protocol/) to get real press, repeat and release events, which note repeat needs to know how long you hold a pad.

Terminals that report key releases:

- kitty, Ghostty, foot, Alacritty, Warp, Rio
- iTerm2 3.5 or newer
- WezTerm, with `enable_kitty_keyboard = true` in its config
- Windows Terminal 1.25 or newer
- VS Code's terminal 1.109 or newer

Everywhere else (macOS Terminal, GNOME Terminal, and inside tmux for now) every pad still plays when you hit it; tDrums only estimates releases from your keyboard's auto-repeat, so note repeat is less exact. The header says "releases estimated" when that's the case and there's room, and the help (`?`) shows which mode you're in.

## Sound

A drum machine lives or dies on timing, so tDrums mixes its own audio and streams it to one long-running player, scheduling each hit ahead of time. It looks for one of these on your `PATH`:

- `pacat` (PulseAudio and PipeWire) or `aplay` (ALSA) on Linux
- `play` from SoX, or `ffplay`, anywhere

Without one, tDrums falls back to playing each hit as its own file through `afplay` (macOS), `pw-play` or `paplay` (Linux), or PowerShell (Windows). That works, but the timing is looser, so install SoX if you can.

To use another player, pass a command that reads raw 16-bit little-endian audio from stdin with `--stream`, or one that plays a file with `--player`:

```bash
tdrums --stream "pacat --raw --format=s16le --rate={rate} --channels={channels}"
tdrums --player "mpv --no-video --really-quiet {file}"
```

If recorded hits land a little late, measure how much your output lags with `tdrums --calibrate`. Before the main screen opens, tDrums plays a bar of clicks to find the beat, then three more: listen to the first four clicks, then tap `Space` (or any pad key) on each click you hear. It takes about ten seconds. It shows the latency it measured, and `Enter` saves it as `latency` in your [settings file](#settings), so every later start uses it; `Esc` starts tDrums without saving it, and `R` measures again. If fewer than eight taps land near a click, or they're too uneven, it says so and there is nothing to save. With no streaming player (see above) the screen says it needs one, and `Esc` goes on. The saved value is your player's own delay: tDrums adds the couple of milliseconds its limiter holds sound back, and places recorded hits, the playhead and `--sync` by when each step is heard. You can also set it by hand with `--latency 0.05`.

## Development

```bash
yarn install
yarn build    # compile to dist
yarn dev      # recompile on change
yarn test     # build, then run the tests
yarn lint     # prettier and xo
yarn screenshots  # retake the readme's screenshots with tsoundkit-shots: the scenes are in scripts/scenes.mjs (needs tmux; ffmpeg for the GIFs)
```

The parts that don't touch the screen are kept separate so they can be reused by bigger instruments later:

- `src/audio` holds the mixer and the streaming and file outputs.
- `src/sequencer` holds patterns and the lookahead transport with swing; `src/export.ts` writes WAV and MIDI.
- `src/drums/midi.ts` says which pad each MIDI note plays, and how hard.
- Key press, repeat and release (in kitty and legacy terminals alike), MIDI devices, WAV and MIDI encoding and the shared key map come from [tSoundKit](https://github.com/gfargo/tSoundKit); `src/ui/keys.ts` holds tDrums's own keys.
- `src/machine.ts` is the drum machine itself, with no UI: the Ink app in `src/ui` only renders its state and sends it keys. Its parts are in `src/machine`: the step scheduler, the pads' sounds, the pattern edits, the `--sync` link, and the state and options types.

## Releasing

Releases are made by [release-please](https://github.com/googleapis/release-please) from [Conventional Commits](https://www.conventionalcommits.org/) on `main`. It keeps a release pull request open that bumps the version and updates `changelog.md`. Merging that pull request tags the release and stages it on npm from GitHub Actions, with provenance. It goes live once a maintainer approves it under Staged Packages on npmjs.com.

## License

MIT © gfargo
