import type { Bank } from './bank.js'

/**
A change U can take back: the bank before it, and what it was, for the
message ("Undid: Kick, step 3 on").
*/
export type Change = {
  readonly bank: Bank
  /**
  What the change did, as the undo and redo messages name it.
  */
  readonly label: string
  /**
  A clear, which Backspace takes back and Ctrl+Y does again, as in the
  other apps (DECISION 2). `what` names what was cleared ("pattern 1").
  */
  readonly cleared?: string
}

export type ChangeInfo = Omit<Change, 'bank'>

/**
Whole changes to the bank, newest last, for U (undo) and Y (redo). Recorded
hits one at a time are `UndoHistory`'s, for Backspace and Ctrl+Y.
*/
export class BankHistory {
  private readonly done: Change[] = []
  private undone: Change[] = []

  constructor(private readonly limit = 100) {}

  get canUndo(): boolean {
    return this.done.length > 0
  }

  get canRedo(): boolean {
    return this.undone.length > 0
  }

  /**
  The change U would take back next.
  */
  get last(): ChangeInfo | undefined {
    return this.done.at(-1)
  }

  /**
  The change Y would do again next.
  */
  get next(): ChangeInfo | undefined {
    return this.undone.at(-1)
  }

  /**
  Remember the bank as it was before a change. What was undone before it
  can no longer be redone.
  */
  push(bank: Bank, info: ChangeInfo): void {
    this.done.push({ bank, ...info })
    if (this.done.length > this.limit) {
      this.done.shift()
    }

    this.undone = []
  }

  /**
  Take the last change back: returns the bank to go back to, and what the
  change was. `current` is kept for redo.
  */
  undo(current: Bank): Change | undefined {
    const change = this.done.pop()
    if (change) {
      this.undone.push({ ...change, bank: current })
    }

    return change
  }

  /**
  Do the change taken back last again: returns the bank to go to.
  */
  redo(current: Bank): Change | undefined {
    const change = this.undone.pop()
    if (change) {
      this.done.push({ ...change, bank: current })
    }

    return change
  }
}
