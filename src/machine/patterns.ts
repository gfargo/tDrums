import { clearedMessage } from '@gfargo/tsoundkit/undo'
import { PATTERN_SLOTS, type Bank } from '../bank.js'
import type { ChangeInfo } from '../history.js'
import { PADS } from '../drums/pads.js'
import {
  clearPattern,
  clearTrack,
  cycleChance,
  cycleRatchet,
  cycleStep,
  extendPattern,
  fillEuclidean,
  getChance,
  getRatchet,
  getRow,
  getStep,
  hitCount,
  LENGTHS,
  isEmpty,
  nextEmpty,
  MAX_STEPS,
  pasteTrack,
  rowLength,
  rowStep,
  setRowLength,
  shiftTrack,
  toggleStep,
  type Level,
  type Pattern,
  type Row,
} from '../sequencer/pattern.js'
import { plural, type MachineCore } from './state.js'

/**
What a step's level is called in messages.
*/
const LEVEL_NAMES: Record<Level, string> = {
  0: 'off',
  1: 'ghost',
  2: 'on',
  3: 'accent',
}

/**
What the two step keys do next to a step at each level.
*/
const NEXT_KEYS: Record<Level, string> = {
  0: '  (. adds a hit)',
  1: '  (. takes it out)',
  2: '  (, accents it, . takes it out)',
  3: '  (, makes it a ghost, . takes it out)',
}

export type PatternEditorHost = MachineCore & {
  readonly showMessage: (message: string) => void
  readonly preview: (track: number, level: Level) => void
}

/**
The edits to the pattern being edited, its steps and its rows, each with
its undo label and the message that says what it did. The machine's
methods of the same names call these.
*/
export class PatternEditor {
  // The row Shift+P copied, for P to paste. Not saved.
  private copiedRow: { track: number; row: Row } | undefined

  constructor(private readonly host: PatternEditorHost) {}

  private get bank(): Bank {
    return this.host.getState().bank
  }

  private get currentPattern(): Pattern {
    return this.bank.patterns[this.bank.current]!
  }

  copyPatternTo(index: number): void {
    if (index < 0 || index >= PATTERN_SLOTS || index === this.bank.current) {
      return
    }

    const patterns = this.bank.patterns.with(index, this.currentPattern)
    this.host.updateBank(
      { ...this.bank, patterns },
      `copying pattern ${this.bank.current + 1} to ${index + 1}`
    )
    this.host.showMessage(
      `Copied pattern ${this.bank.current + 1} to ${index + 1}`
    )
  }

  /**
  Copy the pattern into the next empty one. Returns which that was.
  */
  copyToNext(): number | undefined {
    const from = this.bank.current
    if (isEmpty(this.currentPattern)) {
      this.host.showMessage(`Pattern ${from + 1} is empty`)
      return undefined
    }

    const slot = nextEmpty(
      this.bank.patterns.map((pattern) => isEmpty(pattern)),
      from
    )
    if (slot === undefined) {
      this.host.showMessage(
        `All ${PATTERN_SLOTS} patterns have hits: clear one to copy into`
      )
      return undefined
    }

    this.copyPatternTo(slot)
    return slot
  }

  editPattern(
    change: (pattern: Pattern) => Pattern,
    undo: ChangeInfo | string = 'the last edit'
  ): boolean {
    const next = change(this.currentPattern)
    if (next === this.currentPattern) {
      return false
    }

    const patterns = this.bank.patterns.with(this.bank.current, next)
    this.host.updateBank({ ...this.bank, patterns }, undo)
    return true
  }

  toggleStep(track: number, at: number): void {
    this.editStep(track, at, toggleStep)
  }

  cycleStep(track: number, at: number): void {
    this.editStep(track, at, cycleStep)
  }

  cycleChance(track: number, at: number, direction: 1 | -1): void {
    const step = this.ownStep(track, at)
    this.editPattern(
      (pattern) => cycleChance(pattern, track, step, direction),
      `${PADS[track]!.name}, step ${step + 1}'s chance`
    )
    const chance = getChance(this.currentPattern, track, step)
    this.host.showMessage(
      `${PADS[track]!.name}, step ${step + 1}: ${
        chance === 100 ? 'plays every time' : `plays ${chance}% of the time`
      }`
    )
  }

  cycleRatchet(track: number, at: number, direction: 1 | -1): void {
    const step = this.ownStep(track, at)
    this.editPattern(
      (pattern) => cycleRatchet(pattern, track, step, direction),
      `${PADS[track]!.name}, step ${step + 1}'s quick hits`
    )
    const count = getRatchet(this.currentPattern, track, step)
    this.host.showMessage(
      `${PADS[track]!.name}, step ${step + 1}: ${plural(count, 'hit')}`
    )
  }

  clearPattern(): void {
    const what = `pattern ${this.bank.current + 1}`
    if (
      this.editPattern(clearPattern, {
        label: `clearing ${what}`,
        cleared: what,
      })
    ) {
      this.host.showMessage(clearedMessage(what))
    }
  }

  clearTrack(track: number): void {
    const what = `the ${PADS[track]!.name} row`
    if (
      this.editPattern((pattern) => clearTrack(pattern, track), {
        label: `clearing ${what}`,
        cleared: what,
      })
    ) {
      this.host.showMessage(clearedMessage(what))
    }
  }

  shiftTrack(track: number, by: 1 | -1): void {
    const { name } = PADS[track]!
    this.editPattern(
      (pattern) => shiftTrack(pattern, track, by),
      `moving the ${name} row`
    )
    this.host.showMessage(
      `Moved the ${name} row a step ${by === 1 ? 'later' : 'earlier'}`
    )
  }

  copyTrack(track: number): void {
    const pattern = this.currentPattern
    const length = rowLength(pattern, track)
    const row = getRow(pattern, track, length)
    this.copiedRow = {
      track,
      row: length < pattern.length ? { ...row, rowLength: length } : row,
    }
    this.host.showMessage(`Copied the ${PADS[track]!.name} row (P pastes it)`)
  }

  pasteTrack(track: number): void {
    const copied = this.copiedRow
    if (copied === undefined) {
      this.host.showMessage('Nothing copied yet (Shift+P copies a row)')
      return
    }

    const from = PADS[copied.track]!.name
    const to = PADS[track]!.name
    const what = from === to ? `the ${from} row` : `the ${from} row onto ${to}`
    this.editPattern(
      (pattern) => pasteTrack(pattern, track, copied.row),
      `pasting ${what}`
    )
    this.host.showMessage(`Pasted ${what} (U undoes it)`)
  }

  spreadHits(track: number, change: 1 | -1): void {
    const length = rowLength(this.currentPattern, track)
    const hits = Math.max(
      0,
      Math.min(length, hitCount(this.currentPattern, track) + change)
    )
    this.editPattern(
      (pattern) => fillEuclidean(pattern, track, hits),
      `spreading the ${PADS[track]!.name} hits`
    )
    this.host.showMessage(
      `${PADS[track]!.name}: ${plural(hits, 'hit')} spread over ${length} steps`
    )
  }

  setRowEnd(track: number, step: number): void {
    const pattern = this.currentPattern
    const { name } = PADS[track]!
    const end = Math.max(1, Math.min(pattern.length, step + 1))
    const length =
      end === rowLength(pattern, track) || end === pattern.length
        ? pattern.length
        : end
    this.editPattern(
      (current) => setRowLength(current, track, length),
      `the ${name} row's end`
    )
    this.host.showMessage(
      length === pattern.length
        ? `${name} row: the whole pattern (${pattern.length} steps)`
        : `${name} row: ${length} steps, repeating inside ${pattern.length}`
    )
  }

  cycleLength(direction: 1 | -1): void {
    const { length } = this.currentPattern
    const slot = this.bank.current + 1
    const next = (direction === 1 ? LENGTHS : LENGTHS.toReversed()).find(
      (candidate) => (direction === 1 ? candidate > length : candidate < length)
    )
    if (next === undefined) {
      this.host.showMessage(
        direction === 1
          ? `Pattern ${slot} is ${length} steps, the longest (Shift+L shortens)`
          : `Pattern ${slot} is ${length} steps, the shortest (L lengthens)`
      )
      return
    }

    this.editPattern(
      (pattern) => extendPattern(pattern, next),
      `pattern ${slot}'s length`
    )
    this.host.showMessage(`Pattern ${slot}: ${next} steps`)
  }

  /**
  Play the pattern twice as one, so that the second time round can go another
  way.
  */
  doubleLength(): void {
    const { length } = this.currentPattern
    const slot = this.bank.current + 1
    if (length * 2 > MAX_STEPS) {
      this.host.showMessage(
        `Pattern ${slot} is ${length} steps: twice that is over ${MAX_STEPS}`
      )
      return
    }

    this.editPattern(
      (pattern) => extendPattern(pattern, length * 2),
      `pattern ${slot}'s length`
    )
    this.host.showMessage(
      `Pattern ${slot}: ${length * 2} steps, the second half a copy`
    )
  }

  /**
  Which of a row's own steps an edit on a step of the pattern changes: past
  a short row's end, the step it repeats there.
  */
  private ownStep(track: number, step: number): number {
    return rowStep(this.currentPattern, track, step)
  }

  /**
  Change a step's level, hear it while stopped, and say what it is now.
  */
  private editStep(
    track: number,
    at: number,
    change: (pattern: Pattern, track: number, step: number) => Pattern
  ): void {
    const step = this.ownStep(track, at)
    const where = `${PADS[track]!.name}, step ${step + 1}`
    this.editPattern((pattern) => change(pattern, track, step), where)
    const level = getStep(this.currentPattern, track, step)
    // Named, so that "." and "," are learned by using them.
    this.host.showMessage(`${where}: ${LEVEL_NAMES[level]}${NEXT_KEYS[level]}`)
    if (level > 0 && !this.host.getState().playing) {
      this.host.preview(track, level)
    }
  }
}
