import type { BoundingBox } from "../types.js";
import type { ExtractedPage, GraphicPrimitive, PositionedTextItem, TextLine } from "./loader.js";

export interface VerticalBand {
  topY: number;
  bottomY: number;
}

function boxesOverlapOrNear(a: BoundingBox, b: BoundingBox, padX: number, padY: number): boolean {
  return (
    a.x - padX <= b.x + b.width &&
    a.x + a.width + padX >= b.x &&
    a.y - padY <= b.y + b.height &&
    a.y + a.height + padY >= b.y
  );
}

export function unionBoxes(boxes: BoundingBox[]): BoundingBox {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const b of boxes) {
    if (b.x < x0) x0 = b.x;
    if (b.y < y0) y0 = b.y;
    if (b.x + b.width > x1) x1 = b.x + b.width;
    if (b.y + b.height > y1) y1 = b.y + b.height;
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export function clampBox(box: BoundingBox, pageW: number, pageH: number, pad = 0): BoundingBox {
  const x = Math.max(0, box.x - pad);
  const y = Math.max(0, box.y - pad);
  const right = Math.min(pageW, box.x + box.width + pad);
  const bottom = Math.min(pageH, box.y + box.height + pad);
  return {
    x,
    y,
    width: Math.max(0, right - x),
    height: Math.max(0, bottom - y),
  };
}

/**
 * Identify student answer/scratchpad grid ("kratka") primitives.
 * In CKE PDFs, student grids are made of hundreds of tiny ~13.7pt x 0.5pt segments
 * (5mm grid) or tiny dot squares (< 4x4pt) spanning a wide horizontal band.
 */
function findStudentGridYRange(page: ExtractedPage, band: VerticalBand): number | null {
  const horizSegmentsByRow = new Map<number, number>();
  const vertSegmentsByRow = new Map<number, number>();

  for (const g of page.graphics) {
    if (g.kind !== "vector") continue;
    const { y, width, height } = g.bbox;
    if (y < band.topY || y > band.bottomY) continue;
    // Standard 5mm kratka horizontal cell edge: ~13.7pt x 0.5pt
    if (width >= 9 && width <= 19 && height <= 2.2) {
      const rowKey = Math.round(y / 2) * 2;
      horizSegmentsByRow.set(rowKey, (horizSegmentsByRow.get(rowKey) ?? 0) + 1);
    }
    // Standard 5mm kratka vertical cell edge: ~0.5pt x 13.8pt (used in 2014 & older exams)
    if (height >= 9 && height <= 19 && width <= 2.2) {
      const rowKey = Math.round(y / 2) * 2;
      vertSegmentsByRow.set(rowKey, (vertSegmentsByRow.get(rowKey) ?? 0) + 1);
    }
  }

  // A student kratka row has >= 15 repeated 5mm segments across the page (~25-32 segments per full width)
  const gridRows: number[] = [];
  for (const [rowY, count] of horizSegmentsByRow.entries()) {
    if (count >= 15) gridRows.push(rowY);
  }
  for (const [rowY, count] of vertSegmentsByRow.entries()) {
    if (count >= 15) gridRows.push(rowY);
  }
  if (gridRows.length >= 2) {
    gridRows.sort((a, b) => a - b);
    return gridRows[0] - 4;
  }

  // Also detect classic full-width lined/squared scratchpad grids (many >380pt horizontal lines spaced ~14pt apart)
  const wideLines = page.graphics
    .filter(
      (g) =>
        g.kind === "vector" &&
        g.bbox.y >= band.topY &&
        g.bbox.y <= band.bottomY &&
        g.bbox.width >= 380 &&
        g.bbox.height <= 2.2,
    )
    .map((g) => g.bbox.y)
    .sort((a, b) => a - b);

  if (wideLines.length >= 6) {
    // Check if there's a dense block of evenly spaced wide lines (spacing 11..18pt)
    for (let i = 0; i <= wideLines.length - 6; i++) {
      const diffs = [
        wideLines[i + 1] - wideLines[i],
        wideLines[i + 2] - wideLines[i + 1],
        wideLines[i + 3] - wideLines[i + 2],
        wideLines[i + 4] - wideLines[i + 3],
      ];
      if (diffs.every((d) => d >= 10 && d <= 20)) {
        return wideLines[i] - 2;
      }
    }
  }

  return null;
}

/**
 * Determine if a graphic primitive is non-figure layout chrome
 * (header banner, page footer logo, examiner margin box, fraction bar, square-root glyph, kratka cell).
 */
function isLayoutChrome(
  g: GraphicPrimitive,
  page: ExtractedPage,
  headerLineYs: number[],
): boolean {
  const { x, y, width, height } = g.bbox;

  // Outside printable content area (page header/footer, left/right examiner scoring strips)
  if (y < 42 || y + height > page.height - 52) return true;
  if (x + width < 62 || x > page.width - 68) return true;

  // Full-page border or huge background rect
  if (width > page.width * 0.88 && height > page.height * 0.7) return true;

  // Task header gray banner (e.g., 456x14.6pt)
  if (g.kind === "vector" && width > 350 && height >= 9 && height <= 28) {
    return true;
  }

  // Small icon/badge sitting right on a "Zadanie X." header line (e.g., CKE info icon 42x17pt)
  if (
    g.kind === "image" &&
    width < 75 &&
    height < 28 &&
    headerLineYs.some((hy) => Math.abs(y - hy) < 12)
  ) {
    return true;
  }

  // Tiny dots / noise
  if (g.kind === "vector" && width < 3.5 && height < 3.5) {
    return true;
  }

  // Standard 5mm kratka micro-segments
  if (
    g.kind === "vector" &&
    ((width >= 9 && width <= 19 && height <= 1.8) ||
      (height >= 9 && height <= 19 && width <= 1.8))
  ) {
    return true;
  }

  // Thin short horizontal rules: math fraction bars, underline blanks, overlines
  if (g.kind === "vector" && height <= 2.2 && width < 95) {
    return true;
  }

  // Tiny inline math glyphs drawn as vectors (e.g., square root signs in 2014 PDFs ~14x12pt)
  if (g.kind === "vector" && width <= 22 && height <= 20) {
    // Check if it sits directly inside a regular text line
    const onTextLine = page.lines.some(
      (line) =>
        line.text.length > 6 &&
        y >= line.y - 6 &&
        y + height <= line.bottomY + 6 &&
        x >= line.x - 10 &&
        x + width <= line.rightX + 10,
    );
    if (onTextLine) return true;
  }

  return false;
}

/**
 * Detect whether a clustered bounding box is merely a text-heavy answer table
 * (such as True/False "P | F" table or "Wybierz A/B oraz C/D" table) rather than a visual figure.
 */
function isTextTableNotFigure(
  box: BoundingBox,
  page: ExtractedPage,
  clusterPrimitives: GraphicPrimitive[],
): boolean {
  // Inspect text lines overlapping this box horizontally & vertically
  const innerLines = page.lines.filter(
    (l) =>
      (l.y + l.bottomY) / 2 >= box.y - 6 &&
      (l.y + l.bottomY) / 2 <= box.y + box.height + 6 &&
      l.x < box.x + box.width + 12 &&
      l.rightX > box.x - 12,
  );
  const combinedText = innerLines.map((l) => l.text).join(" ");
  const totalChars = innerLines.reduce((acc, l) => acc + l.text.length, 0);

  // Explicit True/False answer table ("... P F") — never a figure!
  if (/\bP\s+F\b/.test(combinedText) && box.width > 240 && box.height < 160) {
    return true;
  }

  // Examiner grading table ("Wypełnia egzaminator | Nr zadania | Maks. liczba pkt") — never a figure!
  if (
    /Wypełnia\s+egzaminator|Maks\.\s*liczba\s+pkt|Uzyskana\s+liczba\s+pkt|Nr\s+zadania/i.test(
      combinedText,
    )
  ) {
    return true;
  }

  const hasAnyImage = clusterPrimitives.some((p) => p.kind === "image");
  if (hasAnyImage) return false;

  // Check if all vector primitives in this cluster are strictly axis-aligned thin lines or rectangles
  // (no diagonals, no curves, no high-complexity polygons)
  const hasCurvedOrDiagonal = clusterPrimitives.some((p) => {
    const { width, height } = p.bbox;
    const isThinAxisLine = width <= 2.5 || height <= 2.5;
    if (isThinAxisLine) return false;
    // Filled/stroked simple rectangle in pdfjs has complexity <= 13 (moveTo + 3 lineTo + closePath = 13)
    if ((p.complexity ?? 0) > 14) return true;
    // Diagonal line has both width > 6 and height > 6 with complexity 6 (moveTo + lineTo)
    if (p.complexity === 6 && width > 6 && height > 6) return true;
    return false;
  });

  if (hasCurvedOrDiagonal) return false;

  if (innerLines.length === 0) {
    // Pure empty grid/box (e.g. blank table or answer box)
    if (box.width > 360 && box.height < 42) return true;
    return false;
  }

  // Prose table with full sentences or single fill-in-the-blank box
  const hasProseSentence = innerLines.some((l) => l.text.split(/\s+/).length >= 5 && l.text.length >= 28);
  const looksLikeFillBlankBox = box.height < 48 && totalChars > 20;

  if (looksLikeFillBlankBox) return true;
  if (hasProseSentence && box.width > 300) return true;

  return false;
}

/**
 * Determine whether a text item looks like a short diagram label
 * (e.g., "A", "B", "x", "y", "−4", "60°", "α", "Rysunek 1.") rather than prose.
 */
function isDiagramLabelItem(item: PositionedTextItem, line: TextLine | undefined): boolean {
  const s = item.str.trim();
  if (!s) return false;
  // Never absorb task headers, choice labels ("A.", "B.", "C.", "D."), or full prose lines
  if (/^Zadanie\s+\d/i.test(s)) return false;
  if (/^[A-F]\.$/.test(s)) return false;
  if (line && line.text.length > 26 && !/^Rysunek\s+\d/i.test(line.text)) {
    return false;
  }
  if (line && /^[A-F]\.\s+.{15,}/.test(line.text)) {
    return false;
  }
  if (line && /^Rysunek\s+\d/i.test(line.text)) return true;
  return s.length <= 14;
}

/**
 * Detect visual figure bounding boxes within a task's vertical band on a single page.
 * Handles both vector drawings (geometry, coordinate planes, number lines)
 * and raster images (plus CKE's hybrid vector + raster-label diagrams).
 */
export function detectFiguresInBand(
  page: ExtractedPage,
  band: VerticalBand,
): BoundingBox[] {
  // Trim the band before any student answer kratka ("Brudnopis" or 5mm grid)
  const gridStartY = findStudentGridYRange(page, band);
  const effectiveBottomY =
    gridStartY !== null ? Math.min(band.bottomY, gridStartY) : band.bottomY;

  if (effectiveBottomY - band.topY < 18) return [];

  const headerLineYs = page.lines
    .filter((l) => /^Zadanie\s+\d/i.test(l.text))
    .map((l) => l.y);

  // Filter candidate graphic primitives inside the effective task band
  const candidates = page.graphics.filter((g) => {
    const cy = g.bbox.y + g.bbox.height / 2;
    if (cy < band.topY - 2 || cy > effectiveBottomY + 2) return false;
    if (isLayoutChrome(g, page, headerLineYs)) return false;
    return true;
  });

  if (candidates.length === 0) return [];

  // Connected-component clustering with tight spatial tolerance:
  // Keeps vector lines + vertex/axis labels tightly grouped while avoiding horizontal merges
  // between side-by-side A/B choice diagrams.
  const PAD_X = 16;
  const PAD_Y = 18;

  const visited = new Uint8Array(candidates.length);
  const clusters: GraphicPrimitive[][] = [];

  for (let i = 0; i < candidates.length; i++) {
    if (visited[i]) continue;
    visited[i] = 1;
    const queue = [i];
    const group: GraphicPrimitive[] = [candidates[i]];

    while (queue.length > 0) {
      const idx = queue.pop()!;
      const cur = candidates[idx].bbox;
      for (let j = 0; j < candidates.length; j++) {
        if (visited[j]) continue;
        if (boxesOverlapOrNear(cur, candidates[j].bbox, PAD_X, PAD_Y)) {
          visited[j] = 1;
          queue.push(j);
          group.push(candidates[j]);
        }
      }
    }
    clusters.push(group);
  }

  // Build map from textItem -> containing line for quick prose checks
  const itemToLine = new Map<PositionedTextItem, TextLine>();
  for (const line of page.lines) {
    for (const item of line.items) {
      itemToLine.set(item, line);
    }
  }

  const figureBoxes: BoundingBox[] = [];

  for (const cluster of clusters) {
    let box = unionBoxes(cluster.map((c) => c.bbox));

    // Reject tiny isolated artifacts (e.g., stray tiny image or lone short segment)
    const isNumberLine = box.width >= 110 && box.height >= 10 && box.height < 42;
    const isRegularFigure = box.width >= 42 && box.height >= 30;
    if (!isNumberLine && !isRegularFigure) continue;

    // Require at least 2 primitives OR a single sizable image/complex vector shape
    const maxComplexity = Math.max(...cluster.map((c) => c.complexity ?? 1));
    const hasSizableImage = cluster.some(
      (c) => c.kind === "image" && c.bbox.width >= 40 && c.bbox.height >= 28,
    );
    if (cluster.length === 1 && !hasSizableImage && maxComplexity <= 13 && box.height < 38) {
      continue;
    }

    // Reject text-heavy tables (P/F tables, A/B fill-in-the-blank tables)
    if (isTextTableNotFigure(box, page, cluster)) continue;

    // Expand box to capture short adjacent diagram labels (A, B, C, x, y, -2, Rysunek 1.)
    const labelBoxes: BoundingBox[] = [box];
    for (const item of page.textItems) {
      const itemBox: BoundingBox = {
        x: item.x,
        y: item.y,
        width: Math.max(item.width, item.fontSize * 0.6),
        height: item.height,
      };
      if (itemBox.y < band.topY || itemBox.y + itemBox.height > effectiveBottomY) {
        continue;
      }
      if (!boxesOverlapOrNear(box, itemBox, 18, 14)) continue;
      if (isDiagramLabelItem(item, itemToLine.get(item))) {
        labelBoxes.push(itemBox);
      }
    }

    box = unionBoxes(labelBoxes);

    // Clamp to task band and page bounds with clean visual padding
    const padded = clampBox(box, page.width, page.height, 8);
    padded.y = Math.max(band.topY, padded.y);
    const maxBottom = Math.min(effectiveBottomY + 6, page.height - 45);
    if (padded.y + padded.height > maxBottom) {
      padded.height = Math.max(0, maxBottom - padded.y);
    }

    if (padded.width >= 40 && padded.height >= 16) {
      figureBoxes.push(padded);
    }
  }

  // Merge any figure boxes that ended up overlapping after label expansion
  figureBoxes.sort((a, b) => a.y - b.y || a.x - b.x);
  const merged: BoundingBox[] = [];
  for (const fb of figureBoxes) {
    const prev = merged[merged.length - 1];
    if (prev && boxesOverlapOrNear(prev, fb, 4, 4)) {
      merged[merged.length - 1] = unionBoxes([prev, fb]);
    } else {
      merged.push(fb);
    }
  }

  return merged;
}

/**
 * Compute a clean bounding box covering the entire task content (excluding Brudnopis/kratka)
 * on a given page, for optional task snapshot slicing.
 */
export function computeTaskSnapshotBox(
  page: ExtractedPage,
  band: VerticalBand,
): BoundingBox | null {
  const gridStartY = findStudentGridYRange(page, band);
  const effectiveBottomY =
    gridStartY !== null ? Math.min(band.bottomY, gridStartY) : band.bottomY;

  const bandLines = page.lines.filter(
    (l) =>
      l.y >= band.topY - 4 &&
      l.bottomY <= effectiveBottomY + 4 &&
      !/^Brudnopis$/i.test(l.text) &&
      !/^Strona\s+\d+\s+z\s+\d+/i.test(l.text),
  );

  const figures = detectFiguresInBand(page, band);
  const boxes: BoundingBox[] = [
    ...bandLines.map((l) => ({
      x: l.x,
      y: l.y,
      width: Math.max(10, l.rightX - l.x),
      height: Math.max(8, l.bottomY - l.y),
    })),
    ...figures,
  ];

  if (boxes.length === 0) return null;
  const combined = unionBoxes(boxes);
  // Normalize horizontal span to standard exam column for uniform quiz cards
  combined.x = Math.min(combined.x, 64);
  combined.width = Math.max(combined.width, Math.min(page.width - 64, 532) - combined.x);
  return clampBox(combined, page.width, page.height, 8);
}
