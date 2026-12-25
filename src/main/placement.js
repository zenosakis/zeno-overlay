'use strict';

function panelBounds(area, width, height, point, corner = 'bottom-right') {
  width = Math.min(width, area.width);
  height = Math.min(height, area.height);
  const right = area.x + area.width - width;
  const bottom = area.y + area.height - height;
  const x = point?.x ?? (String(corner).endsWith('left') ? area.x + 20 : right - 20);
  const y = point?.y ?? (String(corner).startsWith('top') ? area.y + 20 : bottom - 20);
  return { x: Math.max(area.x, Math.min(x, right)), y: Math.max(area.y, Math.min(y, bottom)), width, height };
}

function panelShape(width, height, radius) {
  const rows = [{ x: 0, y: radius, width, height: height - radius * 2 }];
  for (let y = 0; y < radius; y++) {
    const x = Math.round(radius - Math.sqrt(radius ** 2 - (radius - y - 0.5) ** 2));
    for (const row of [y, height - y - 1]) rows.push({ x, y: row, width: width - 2 * x, height: 1 });
  }
  return rows;
}

function normalizeScale(value) {
  return Number.isFinite(value) ? Math.max(50, Math.min(200, Math.round(value))) : 100;
}

function panelLayout(area, mode, { width, height }, percent) {
  const factor = Math.min(normalizeScale(percent) / 100, area.width / width, area.height / height);
  return {
    width: Math.ceil(width * factor), height: Math.ceil(height * factor), factor,
    radius: Math.round((mode === 'full' ? 22 : 11) * factor)
  };
}

function resizeFromCorner(start, pointer) {
  const { corner, bounds, area, mode, size, factor } = start;
  const west = corner.endsWith('w');
  const north = corner.startsWith('n');
  const dx = (pointer.x - start.x) * (west ? -1 : 1);
  const dy = (pointer.y - start.y) * (north ? -1 : 1);
  const delta = (dx * bounds.width + dy * bounds.height) / (bounds.width ** 2 + bounds.height ** 2);
  const scale = normalizeScale(100 * factor * (1 + delta));
  const layout = panelLayout(area, mode, size, scale);
  const point = {
    x: bounds.x + (west ? bounds.width - layout.width : 0),
    y: bounds.y + (north ? bounds.height - layout.height : 0)
  };
  return { scale, bounds: panelBounds(area, layout.width, layout.height, point) };
}

module.exports = { panelBounds, panelShape, normalizeScale, panelLayout, resizeFromCorner };
