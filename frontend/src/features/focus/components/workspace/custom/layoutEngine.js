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
 * Compute a normalized horizontal free-space anchor in [0, 1] for a widget of
 * `width` placed at `x` inside `containerWidth`.
 *   0   -> flush left  (x = grid)
 *   0.5 -> exact horizontal center (x = (containerWidth - width) / 2)
 *   1   -> flush right (x = containerWidth - grid - width)
 */
export function computeAnchorX(x, width, containerWidth, grid = SNAP_GRID) {
  const freeSpace = containerWidth - 2 * grid - width;
  if (!Number.isFinite(freeSpace) || freeSpace <= 0) return 0.5;
  const ratio = (x - grid) / freeSpace;
  if (!Number.isFinite(ratio)) return 0;
  return Math.round(Math.max(0, Math.min(1, ratio)) * 1_000_000) / 1_000_000;
}

/**
 * Project a normalized horizontal anchor in [0, 1] back to a pixel `x` coordinate
 * for the given widget `width` and `containerWidth`, clamped inside `[grid, containerWidth - grid - width]`.
 */
export function projectXFromAnchor(anchorX, width, containerWidth, grid = SNAP_GRID) {
  const freeSpace = Math.max(0, containerWidth - 2 * grid - width);
  const clamped =
    typeof anchorX === "number" && Number.isFinite(anchorX)
      ? Math.max(0, Math.min(1, anchorX))
      : 0;
  return grid + Math.round(clamped * freeSpace);
}

/**
 * Check whether two widgets in a candidate list overlap with minimum gap.
 */
function hasAnyOverlap(rects, gap = WIDGET_GAP) {
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      if (rectsOverlap(rects[i], rects[j], gap)) return true;
    }
  }
  return false;
}

/**
 * Compute a non-mutating display layout that preserves relative horizontal alignment
 * (left / center / right / fractional) across container widths and guarantees zero
 * overlap without overwriting canonical saved coordinates.
 *
 * Strategy:
 * 1. Fast path: return `items` untouched if nothing needs projection or fitting.
 * 2. Pass 1 (canonical widths): project each visible widget's `x` using its stored
 *    `anchorX` (or one derived from its `referenceWidth` / `options.referenceWidth`).
 *    Keep exact canonical widths when the projected widgets do not overflow or collide.
 * 3. Pass 2 (constrained fallback): if canonical widths conflict in a narrower container,
 *    proportionally scale widths (clamped to registry `[minWidth, maxWidth]` and
 *    available span) relative to each widget's reference width, re-project from anchor,
 *    and resolve any remaining unavoidable collisions deterministically in reading order
 *    `(y, x, zIndex, id)` using `findNearestFreePosition` anchored near the intended position.
 *
 * Supports both versioned instances (`{ layout }`) and flat legacy rects.
 */
export function fitLayoutToContainer(
  items,
  containerWidth,
  registryOrMeta = {},
  { grid = SNAP_GRID, gap = WIDGET_GAP, referenceWidth = null } = {}
) {
  if (!Array.isArray(items) || items.length === 0) return items;
  if (typeof containerWidth !== "number" || !Number.isFinite(containerWidth) || containerWidth <= grid * 2) {
    return items;
  }

  const rightBound = containerWidth - grid;
  const availableSpan = Math.max(240, rightBound - grid);
  const visible = items.filter((w) => w?.visible);
  if (visible.length === 0) return items;

  const hasExplicitGlobalRef =
    typeof referenceWidth === "number" && Number.isFinite(referenceWidth) && referenceWidth > grid * 2;

  let maxRight = 0;
  let needsFit = false;
  let hasAnchorProjection = false;

  for (let i = 0; i < visible.length; i++) {
    const r = getRect(visible[i]);
    const right = (r.x || 0) + (r.width || 0);
    if (right > maxRight) maxRight = right;

    const itemRefW =
      typeof r.referenceWidth === "number" && Number.isFinite(r.referenceWidth) && r.referenceWidth > grid * 2
        ? r.referenceWidth
        : hasExplicitGlobalRef
          ? referenceWidth
          : null;
    const hasItemAnchor = typeof r.anchorX === "number" && Number.isFinite(r.anchorX);

    if (itemRefW !== null && Math.abs(containerWidth - itemRefW) >= 1) {
      hasAnchorProjection = true;
    } else if (hasItemAnchor && itemRefW === null) {
      hasAnchorProjection = true;
    }

    if ((r.x || 0) < grid || right > rightBound) {
      needsFit = true;
    }
  }

  if (!needsFit && !hasAnchorProjection) {
    return items;
  }

  const computeEffectiveAnchor = (r) => {
    if (typeof r.anchorX === "number" && Number.isFinite(r.anchorX)) {
      return Math.max(0, Math.min(1, r.anchorX));
    }
    const itemRefW =
      typeof r.referenceWidth === "number" && Number.isFinite(r.referenceWidth) && r.referenceWidth > grid * 2
        ? r.referenceWidth
        : hasExplicitGlobalRef
          ? referenceWidth
          : Math.max(containerWidth, maxRight + grid);
    return computeAnchorX(r.x || grid, r.width || 0, itemRefW, grid);
  };

  const getItemRefWidth = (r) => {
    if (typeof r.referenceWidth === "number" && Number.isFinite(r.referenceWidth) && r.referenceWidth > grid * 2) {
      return r.referenceWidth;
    }
    if (hasExplicitGlobalRef) return referenceWidth;
    return Math.max(containerWidth, maxRight + grid);
  };

  // Pass 1: Project `x` via normalized anchor while keeping canonical widths
  let pass1FitsAll = true;
  const pass1Rects = [];
  const pass1ById = new Map();

  for (let i = 0; i < visible.length; i++) {
    const item = visible[i];
    const r = getRect(item);
    const width = Math.min(availableSpan, r.width || 0);
    if ((r.width || 0) > availableSpan) {
      pass1FitsAll = false;
    }
    const anchorX = computeEffectiveAnchor(r);
    const refW = getItemRefWidth(r);
    const isExactRefMatch =
      Math.abs(containerWidth - refW) < 1 && (r.x || 0) >= grid && (r.x || 0) + width <= rightBound;

    const x = isExactRefMatch
      ? r.x
      : projectXFromAnchor(anchorX, width, containerWidth, grid);
    const y = Math.max(grid, r.y || grid);
    const projected = { x, y, width, height: r.height };
    pass1Rects.push(projected);
    pass1ById.set(item.id, projected);
  }

  // If canonical widths fit with zero collisions, return projected layout without shrinking
  if (pass1FitsAll && !hasAnyOverlap(pass1Rects, gap)) {
    let anyChanged = false;
    const result = items.map((item) => {
      if (!item?.visible) return item;
      const r = getRect(item);
      const next = pass1ById.get(item.id);
      if (next.x === r.x && next.y === r.y && next.width === r.width) {
        return item;
      }
      anyChanged = true;
      const fittedRect = { ...r, x: next.x, y: next.y, width: next.width };
      return item.layout && typeof item.layout === "object"
        ? { ...item, layout: fittedRect }
        : { ...item, ...fittedRect };
    });
    return anyChanged ? result : items;
  }

  // Pass 2: Proportionally scale widths relative to each widget's reference span,
  // re-project from anchor, and resolve unavoidable collisions deterministically in reading order.
  const orderedVisible = sortInstancesForResponsiveView(visible);
  const placed = [];
  const pass2ById = new Map();

  for (let i = 0; i < orderedVisible.length; i++) {
    const item = orderedVisible[i];
    const r = getRect(item);
    const metaKey = item.type || item.id;
    const meta = registryOrMeta[metaKey] || {};
    const rawMinW = meta.limits?.minWidth ?? meta.minWidth ?? 240;
    const rawMaxW = meta.limits?.maxWidth ?? meta.maxWidth ?? availableSpan;
    const minW = Math.min(rawMinW, availableSpan);
    const maxW = Math.min(rawMaxW, availableSpan);

    const refW = getItemRefWidth(r);
    const refSpan = Math.max(1, refW - 2 * grid);
    const widthScale = Math.min(1, availableSpan / refSpan);

    const rawWidth = r.width || 0;
    const scaledWidth =
      widthScale < 1
        ? Math.max(minW, Math.min(maxW, Math.round(rawWidth * widthScale)))
        : Math.min(maxW, rawWidth);
    const width = Math.min(availableSpan, scaledWidth);

    const anchorX = computeEffectiveAnchor(r);
    let x = projectXFromAnchor(anchorX, width, containerWidth, grid);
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
    placed.push({ ...fittedRect, visible: true });
    pass2ById.set(item.id, fittedRect);
  }

  return items.map((item) => {
    if (!item?.visible) return item;
    const fittedRect = pass2ById.get(item.id);
    if (!fittedRect) return item;
    const r = getRect(item);
    if (fittedRect.x === r.x && fittedRect.y === r.y && fittedRect.width === r.width) {
      return item;
    }
    return item.layout && typeof item.layout === "object"
      ? { ...item, layout: fittedRect }
      : { ...item, ...fittedRect };
  });
}
