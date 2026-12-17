export const SNAP_GRID = 16;
export const WIDGET_GAP = 12;

export function getRect(item) {
  if (!item || typeof item !== "object") {
    return { x: SNAP_GRID, y: SNAP_GRID, width: 280, height: 120, zIndex: 1 };
  }
  return item.layout && typeof item.layout === "object" ? item.layout : item;
}

export function rectsOverlap(r1, r2, gap = WIDGET_GAP) {
  const a = getRect(r1);
  const b = getRect(r2);
  return (
    a.x < b.x + b.width + gap &&
    a.x + a.width + gap > b.x &&
    a.y < b.y + b.height + gap &&
    a.y + a.height + gap > b.y
  );
}

export function isPositionFree(candidate, otherWidgets, containerWidth, gap = WIDGET_GAP) {
  const c = getRect(candidate);
  if (c.x < SNAP_GRID) return false;
  if (c.x + c.width > containerWidth - SNAP_GRID) return false;
  if (c.y < SNAP_GRID) return false;

  for (const w of otherWidgets) {
    if (!w.visible) continue;
    if (rectsOverlap(c, w, gap)) {
      return false;
    }
  }
  return true;
}

export function snapToGrid(val, grid = SNAP_GRID) {
  return Math.round(val / grid) * grid;
}

export function floorToGrid(val, grid = SNAP_GRID) {
  return Math.floor(val / grid) * grid;
}

export function findNearestFreePosition({
  targetX,
  targetY,
  width,
  height,
  otherWidgets,
  containerWidth,
  grid = SNAP_GRID,
  gap = WIDGET_GAP,
}) {
  const snappedX = snapToGrid(targetX, grid);
  const snappedY = snapToGrid(targetY, grid);
  const maxX = containerWidth - SNAP_GRID - width;

  const obstacles = [];
  let maxBottom = SNAP_GRID;
  for (let i = 0; i < otherWidgets.length; i++) {
    const w = otherWidgets[i];
    if (!w || !w.visible) continue;
    const r = getRect(w);
    obstacles.push(r);
    const bottom = r.y + r.height;
    if (bottom > maxBottom) maxBottom = bottom;
  }

  const fits = (cx, cy) => {
    if (cx < SNAP_GRID || cx > maxX || cy < SNAP_GRID) return false;
    const cx2 = cx + width + gap;
    const cy2 = cy + height + gap;
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      if (cx < o.x + o.width + gap && cx2 > o.x && cy < o.y + o.height + gap && cy2 > o.y) {
        return false;
      }
    }
    return true;
  };

  if (fits(snappedX, snappedY)) {
    return { x: snappedX, y: snappedY };
  }

  // Early exit if the widget cannot horizontally fit within container bounds
  if (maxX < SNAP_GRID) {
    return { x: SNAP_GRID, y: snapToGrid(maxBottom + gap + SNAP_GRID, grid) };
  }

  const maxSearchDistance = Math.max(containerWidth, 1800);
  const maxSteps = Math.ceil(maxSearchDistance / grid);

  // Iterate perimeter rings in strictly ascending Euclidean distance order (s = 0..step)
  // so the first valid placement is guaranteed closest and returns immediately.
  for (let step = 1; step <= maxSteps; step++) {
    const d = step * grid;
    const xPlusD = snappedX + d;
    const xMinusD = snappedX - d;
    const yPlusD = snappedY + d;
    const yMinusD = snappedY - d;

    const canXPlus = xPlusD >= SNAP_GRID && xPlusD <= maxX;
    const canXMinus = xMinusD >= SNAP_GRID && xMinusD <= maxX;
    const canYPlus = yPlusD >= SNAP_GRID;
    const canYMinus = yMinusD >= SNAP_GRID;

    if (!canXPlus && !canXMinus && !canYPlus && !canYMinus) {
      break;
    }

    // s = 0 (cardinal offsets, distSq = d^2)
    if (canXPlus && fits(xPlusD, snappedY)) return { x: xPlusD, y: snappedY };
    if (canXMinus && fits(xMinusD, snappedY)) return { x: xMinusD, y: snappedY };
    if (canYPlus && fits(snappedX, yPlusD)) return { x: snappedX, y: yPlusD };
    if (canYMinus && fits(snappedX, yMinusD)) return { x: snappedX, y: yMinusD };

    // 0 < s < step (intermediate perimeter offsets, distSq = d^2 + (s * grid)^2)
    for (let s = 1; s < step; s++) {
      const intermediate = s * grid;
      const yPlusS = snappedY + intermediate;
      const yMinusS = snappedY - intermediate;
      const xPlusS = snappedX + intermediate;
      const xMinusS = snappedX - intermediate;

      if (canXPlus) {
        if (fits(xPlusD, yPlusS)) return { x: xPlusD, y: yPlusS };
        if (fits(xPlusD, yMinusS)) return { x: xPlusD, y: yMinusS };
      }
      if (canXMinus) {
        if (fits(xMinusD, yPlusS)) return { x: xMinusD, y: yPlusS };
        if (fits(xMinusD, yMinusS)) return { x: xMinusD, y: yMinusS };
      }
      if (canYPlus) {
        if (fits(xPlusS, yPlusD)) return { x: xPlusS, y: yPlusD };
        if (fits(xMinusS, yPlusD)) return { x: xMinusS, y: yPlusD };
      }
      if (canYMinus) {
        if (fits(xPlusS, yMinusD)) return { x: xPlusS, y: yMinusD };
        if (fits(xMinusS, yMinusD)) return { x: xMinusS, y: yMinusD };
      }
    }

    // s = step (diagonal corners, distSq = 2 * d^2)
    if (canYPlus) {
      if (canXPlus && fits(xPlusD, yPlusD)) return { x: xPlusD, y: yPlusD };
      if (canXMinus && fits(xMinusD, yPlusD)) return { x: xMinusD, y: yPlusD };
    }
    if (canYMinus) {
      if (canXPlus && fits(xPlusD, yMinusD)) return { x: xPlusD, y: yMinusD };
      if (canXMinus && fits(xMinusD, yMinusD)) return { x: xMinusD, y: yMinusD };
    }
  }

  return { x: SNAP_GRID, y: snapToGrid(maxBottom + gap + SNAP_GRID, grid) };
}

export function constrainResize({
  targetWidget,
  intendedWidth,
  intendedHeight,
  otherWidgets,
  containerWidth,
  minWidth = 280,
  maxWidth = 1168,
  minHeight = 120,
  maxHeight = 900,
  grid = SNAP_GRID,
  gap = WIDGET_GAP,
}) {
  const base = getRect(targetWidget);
  const canvasMaxW = Math.max(minWidth, floorToGrid(containerWidth - base.x - SNAP_GRID, grid));
  const upperW = Math.max(minWidth, Math.min(maxWidth, canvasMaxW));
  const upperH = Math.max(minHeight, maxHeight);

  let boundedW = Math.max(minWidth, Math.min(upperW, snapToGrid(intendedWidth, grid)));
  let boundedH = Math.max(minHeight, Math.min(upperH, snapToGrid(intendedHeight, grid)));

  const obstacles = [];
  for (const w of otherWidgets || []) {
    if (!w || !w.visible || w.id === targetWidget.id) continue;
    obstacles.push(getRect(w));
  }

  // Up to two convergence passes ensure clamping one axis never leaves a collision with another neighbor
  for (let pass = 0; pass < 2; pass++) {
    let changed = false;

    for (const o of obstacles) {
      const testRect = {
        x: base.x,
        y: base.y,
        width: boundedW,
        height: boundedH,
      };
      if (!rectsOverlap(testRect, o, gap)) continue;

      const horizontalOnlyOverlaps = rectsOverlap(
        { x: base.x, y: base.y, width: boundedW, height: Math.min(base.height, boundedH) },
        o,
        gap
      );
      const verticalOnlyOverlaps = rectsOverlap(
        { x: base.x, y: base.y, width: Math.min(base.width, boundedW), height: boundedH },
        o,
        gap
      );

      const maxClearW = floorToGrid(o.x - base.x - gap, grid);
      const maxClearH = floorToGrid(o.y - base.y - gap, grid);
      const canClampW = o.x >= base.x + minWidth && maxClearW >= minWidth;
      const canClampH = o.y >= base.y + minHeight && maxClearH >= minHeight;

      if (verticalOnlyOverlaps && !horizontalOnlyOverlaps && canClampH) {
        if (maxClearH < boundedH) {
          boundedH = maxClearH;
          changed = true;
        }
      } else if (horizontalOnlyOverlaps && !verticalOnlyOverlaps && canClampW) {
        if (maxClearW < boundedW) {
          boundedW = maxClearW;
          changed = true;
        }
      } else if (canClampW && canClampH) {
        // Both axes or diagonal corner overlap: trim the axis that expanded past the boundary or yields smaller loss
        const deltaW = Math.max(0, boundedW - base.width);
        const deltaH = Math.max(0, boundedH - base.height);
        if (deltaH >= deltaW) {
          if (maxClearH < boundedH) {
            boundedH = maxClearH;
            changed = true;
          }
        } else if (maxClearW < boundedW) {
          boundedW = maxClearW;
          changed = true;
        }
      } else if (canClampW && maxClearW < boundedW) {
        boundedW = maxClearW;
        changed = true;
      } else if (canClampH && maxClearH < boundedH) {
        boundedH = maxClearH;
        changed = true;
      }
    }

    if (!changed) break;
  }

  return { width: boundedW, height: boundedH };
}

/**
 * Deterministic tablet/mobile reading order: top-to-bottom (`y`), left-to-right (`x`),
 * then `zIndex` and `id` tie-breaking without mutating the source array.
 */
export function sortInstancesForResponsiveView(instances) {
  if (!Array.isArray(instances)) return [];
  return [...instances].sort((a, b) => {
    const ra = getRect(a);
    const rb = getRect(b);
    if (ra.y !== rb.y) return ra.y - rb.y;
    if (ra.x !== rb.x) return ra.x - rb.x;
    const za = ra.zIndex || 1;
    const zb = rb.zIndex || 1;
    if (za !== zb) return za - zb;
    return String(a?.id || "").localeCompare(String(b?.id || ""));
  });
}

/**
 * Compute a non-mutating display layout that fits inside constrained desktop/tablet
 * canvas widths (`containerWidth`) without overwriting saved wide-canvas coordinates.
 * Supports both versioned instances (`{ layout }`) and flat legacy rects.
 */
export function fitLayoutToContainer(
  items,
  containerWidth,
  registryOrMeta = {},
  { grid = SNAP_GRID, gap = WIDGET_GAP } = {}
) {
  if (!Array.isArray(items) || items.length === 0) return items;
  if (typeof containerWidth !== "number" || containerWidth <= grid * 2) return items;

  const rightBound = containerWidth - grid;
  const visible = items.filter((w) => w?.visible);
  if (visible.length === 0) return items;

  let maxRight = 0;
  let needsFit = false;
  for (let i = 0; i < visible.length; i++) {
    const r = getRect(visible[i]);
    const right = (r.x || 0) + (r.width || 0);
    if (right > maxRight) maxRight = right;
    if ((r.x || 0) < grid || right > rightBound) {
      needsFit = true;
    }
  }

  if (!needsFit) return items;

  const availableSpan = Math.max(240, rightBound - grid);
  const originalSpan = Math.max(1, maxRight - grid);
  const scale = Math.min(1, availableSpan / originalSpan);

  const placed = [];
  return items.map((item) => {
    if (!item.visible) return item;

    const r = getRect(item);
    const metaKey = item.type || item.id;
    const meta = registryOrMeta[metaKey] || {};
    const rawMinW = meta.limits?.minWidth ?? meta.minWidth ?? 240;
    const rawMaxW = meta.limits?.maxWidth ?? meta.maxWidth ?? availableSpan;
    const minW = Math.min(rawMinW, availableSpan);
    const maxW = Math.min(rawMaxW, availableSpan);

    const scaledWidth = Math.max(minW, Math.min(maxW, Math.round(r.width * scale)));
    const width = Math.min(availableSpan, scaledWidth);
    let x = grid + Math.round(Math.max(0, (r.x || grid) - grid) * scale);
    if (x + width > rightBound) {
      x = Math.max(grid, rightBound - width);
    }

    let y = Math.max(grid, r.y || grid);
    const candidate = { x, y, width, height: r.height };

    if (placed.some((other) => rectsOverlap(candidate, other, gap))) {
      const resolved = findNearestFreePosition({
        targetX: x,
        targetY: y,
        width,
        height: r.height,
        otherWidgets: placed,
        containerWidth,
        grid,
        gap,
      });
      x = resolved.x;
      y = resolved.y;
    }

    const fittedRect = { ...r, x, y, width };
    placed.push(fittedRect);

    if (item.layout && typeof item.layout === "object") {
      return { ...item, layout: fittedRect };
    }
    return { ...item, ...fittedRect };
  });
}
