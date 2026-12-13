/** A reversible change to some state S. */
export interface Command<S> {
  label: string;
  apply(s: S): void;
  revert(s: S): void;
  /** Commands with the same key issued within MERGE_MS collapse into one undo step (e.g. arrow-key nudges). */
  mergeKey?: string;
  /** Absorb `next` (same mergeKey) into this command. */
  merge?(next: Command<S>): void;
}

export const HISTORY_CAP = 200;
export const MERGE_MS = 700;

export class History<S> {
  private done: Command<S>[] = [];
  private undone: Command<S>[] = [];
  private lastAt = 0;

  constructor(private cap = HISTORY_CAP) {}

  get canUndo() {
    return this.done.length > 0;
  }
  get canRedo() {
    return this.undone.length > 0;
  }
  get size() {
    return this.done.length;
  }

  exec(s: S, cmd: Command<S>, now = Date.now()) {
    cmd.apply(s);
    const last = this.done[this.done.length - 1];
    if (
      last &&
      cmd.mergeKey &&
      last.mergeKey === cmd.mergeKey &&
      last.merge &&
      now - this.lastAt < MERGE_MS
    ) {
      last.merge(cmd);
    } else {
      this.done.push(cmd);
      if (this.done.length > this.cap) this.done.shift();
    }
    this.lastAt = now;
    this.undone = [];
  }

  undo(s: S): Command<S> | null {
    const c = this.done.pop();
    if (!c) return null;
    c.revert(s);
    this.undone.push(c);
    this.lastAt = 0;
    return c;
  }

  redo(s: S): Command<S> | null {
    const c = this.undone.pop();
    if (!c) return null;
    c.apply(s);
    this.done.push(c);
    this.lastAt = 0;
    return c;
  }

  clear() {
    this.done = [];
    this.undone = [];
  }
}
