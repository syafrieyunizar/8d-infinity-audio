/*
 * 8D Infinity Audio: undo history for the side panel.
 * One drag is one step: edits to the same settings merge while the pointer is
 * held down, or when they follow each other within a second (keys, taps).
 */
(function (root) {
  'use strict';
  const MERGE_MS = 1000;
  const LIMIT = 50;

  class UndoStack {
    constructor() { this.steps = []; this.keys = null; this.at = 0; this.held = false; }

    press(now) { this.held = true; if (now - this.at > MERGE_MS) this.keys = null; }
    release() { this.held = false; }

    /** Remember `before`, unless nothing changed or this continues the last step. */
    record(before, after, keys, merge, now) {
      if (JSON.stringify(before) === JSON.stringify(after)) return;
      const same = merge && keys === this.keys && (this.held || now - this.at <= MERGE_MS);
      if (!same) {
        this.steps.push(before);
        if (this.steps.length > LIMIT) this.steps.shift();
      }
      this.keys = merge ? keys : null;
      this.at = now;
    }

    pop() { this.keys = null; return this.steps.pop() || null; }
    get empty() { return this.steps.length === 0; }
  }

  root.I8D.UndoStack = UndoStack;
})(typeof self !== 'undefined' ? self : globalThis);
