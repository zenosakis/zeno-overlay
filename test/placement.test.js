'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { panelBounds, panelShape, panelLayout, normalizeScale, resizeFromCorner } = require('../src/main/placement');

const sizes = { full: { width: 370, height: 460 }, battery: { width: 320, height: 34 }, minimal: { width: 320, height: 58 } };

test('corner drags scale proportionally from the opposite corner in every mode', () => {
  const area = { x: 0, y: 0, width: 2000, height: 1800 };
  for (const [mode, size] of Object.entries(sizes)) {
    const { width, height } = panelLayout(area, mode, size, 100);
    for (const corner of ['nw', 'ne', 'sw', 'se']) {
      const bounds = { x: 600, y: 600, width, height };
      const start = { x: 0, y: 0, area, mode, size, factor: 1, corner, bounds };
      const west = corner.endsWith('w');
      const north = corner.startsWith('n');
      for (const delta of [-0.5, 0.5, 1]) {
        const next = resizeFromCorner(start, { x: (west ? -1 : 1) * width * delta, y: (north ? -1 : 1) * height * delta });
        assert.equal(next.scale, (1 + delta) * 100);
        assert.equal(next.bounds.x, 600 - (west ? width * delta : 0));
        assert.equal(next.bounds.y, 600 - (north ? height * delta : 0));
      }
    }
  }
});

test('scale all modes and fit the work area without changing aspect ratio', () => {
  const area = { width: 1920, height: 1080 };
  assert.equal(normalizeScale(undefined), 100);
  assert.equal(normalizeScale(1), 50);
  assert.equal(normalizeScale(400), 200);
  assert.equal(panelLayout(area, 'battery', sizes.battery, 50).height, 17);
  assert.equal(panelLayout(area, 'minimal', sizes.minimal, 137).width, 439);
  assert.equal(panelLayout(area, 'full', sizes.full, 150).height, 690);
  assert.equal(panelLayout(area, 'full', { width: 370, height: 720 }, 200).factor, 1.5);
});

test('restore position on left display and clamp after disconnect or expansion', () => {
  const area = { x: -1280, y: 0, width: 1280, height: 720 };
  const saved = { x: -600, y: 600 };
  assert.deepEqual(panelBounds(area, 450, 66, saved), { ...saved, width: 450, height: 66 });
  assert.equal(panelBounds(area, 370, 460, saved).y, 260);
  assert.equal(panelBounds({ ...area, x: 0 }, 450, 66, saved).x, 0);
  assert.equal(panelBounds(area, 450, 66).x, -470);
});

test('rounded panel excludes transparent corners without gaps', () => {
  const shape = panelShape(450, 66, 14);
  assert.equal(shape.reduce((sum, rect) => sum + rect.height, 0), 66);
  assert.ok(shape.find(rect => rect.y === 0).x > 0);
  assert.equal(shape[0].width, 450);
});

