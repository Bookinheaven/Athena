export const SNAP_GRID = 16;
export const WIDGET_GAP = 12;

export function rectsOverlap(r1, r2, gap = WIDGET_GAP) {
  return (
    r1.x < r2.x + r2.width + gap &&
    r1.x + r1.width + gap > r2.x &&
    r1.y < r2.y + r2.height + gap &&
    r1.y + r1.height + gap > r2.y
  );
}

export function isPositionFree(candidate, otherWidgets, containerWidth, gap = WIDGET_GAP) {
  if (candidate.x < SNAP_GRID) return false;
  if (candidate.x + candidate.width > containerWidth - SNAP_GRID) return false;
  if (candidate.y < SNAP_GRID) return false;

  for (const w of otherWidgets) {
    if (!w.visible) continue;
    if (rectsOverlap(candidate, w, gap)) {
      return false;
    }
  }
  return true;
}

export function snapToGrid(val, grid = SNAP_GRID) {
  return Math.round(val / grid) * grid;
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
    obstacles.push(w);
    const bottom = w.y + w.height;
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
  minHeight = 120,
  grid = SNAP_GRID,
  gap = WIDGET_GAP,
}) {
  let boundedW = Math.max(
    minWidth,
    Math.min(containerWidth - targetWidget.x - SNAP_GRID, snapToGrid(intendedWidth, grid))
  );
  let boundedH = Math.max(minHeight, snapToGrid(intendedHeight, grid));

  for (const w of otherWidgets) {
    if (!w.visible || w.id === targetWidget.id) continue;

    const testRect = {
      x: targetWidget.x,
      y: targetWidget.y,
      width: boundedW,
      height: boundedH,
    };

    if (rectsOverlap(testRect, w, gap)) {
      if (w.x >= targetWidget.x + minWidth) {
        boundedW = Math.min(boundedW, Math.max(minWidth, snapToGrid(w.x - targetWidget.x - gap, grid)));
      }
      if (w.y >= targetWidget.y + minHeight) {
        boundedH = Math.min(boundedH, Math.max(minHeight, snapToGrid(w.y - targetWidget.y - gap, grid)));
      }
    }
  }

  return { width: boundedW, height: boundedH };
}
