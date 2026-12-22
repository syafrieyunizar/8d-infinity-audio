// Undo steps, the remembered style and fixed positions. Run: node test/panel.test.js
const assert = require('assert');
require('../src/shared.js');
require('../panel/undo.js');
const { UndoStack, PRESETS, clampSettings, stripLabel } = globalThis.I8D;

const u = new UndoStack();
u.record({ v: 1 }, { v: 1 }, 'v', true, 0);
assert(u.empty, 'no change, no step');

// A slow drag is one step, a later drag of the same slider is another.
u.press(5000);
u.record({ v: 1 }, { v: 2 }, 'v', true, 5000);
u.record({ v: 2 }, { v: 3 }, 'v', true, 9000);
u.release();
u.press(12000);
u.record({ v: 3 }, { v: 4 }, 'v', true, 12000);
u.release();
assert.deepStrictEqual(u.steps, [{ v: 1 }, { v: 3 }]);

// Quick clicks on choices never merge.
u.record({ v: 4 }, { v: 5 }, 'v', false, 12100);
u.record({ v: 5 }, { v: 6 }, 'v', false, 12200);
assert.deepStrictEqual([u.pop(), u.pop(), u.pop(), u.pop(), u.pop()], [{ v: 5 }, { v: 4 }, { v: 3 }, { v: 1 }, null]);

// Editing a style keeps it as the style; matching another one switches to it.
const chill = clampSettings(stripLabel(PRESETS.chill));
assert.strictEqual(chill.style, 'chill');
assert.strictEqual(clampSettings({ ...chill, pattern: 'point' }).style, 'chill');
assert.strictEqual(clampSettings({ ...chill, ...stripLabel(PRESETS.party) }).style, 'party');
assert.strictEqual(clampSettings({ room: 0.5, style: 'nope' }).style, 'classic');

// Stay: "back left, above" is left (-x), behind (+z) and up (+y), at the set distance.
const { sourcePositions, DEFAULTS } = globalThis.I8D;
const p = sourcePositions({ ...DEFAULTS, pattern: 'point', stereoOrbit: false, distance: 2, azimuth: -135, elevation: 45 }, 0).left;
for (const [got, want] of [[p.x, -1], [p.y, Math.SQRT2], [p.z, 1]]) assert(Math.abs(got - want) < 1e-9);
assert.strictEqual(clampSettings({ elevation: -90 }).elevation, -45);
console.log('ok');
