import fs from "node:fs";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import type { BoundingBox, PdfInput } from "../types.js";

export interface PositionedTextItem {
  str: string;
  x: number;
  y: number;
  /** Exact PDF baseline Y coordinate in viewport space (top-left origin) */
  baselineY: number;
  width: number;
  height: number;
  fontSize: number;
  fontName: string;
  hasEOL: boolean;
}

export interface TextLine {
  page: number;
  y: number;
  bottomY: number;
  x: number;
  rightX: number;
  text: string;
  items: PositionedTextItem[];
}

export interface GraphicPrimitive {
  kind: "vector" | "image";
  bbox: BoundingBox;
  /** True for filled shapes vs stroked lines */
  isFill?: boolean;
  /** Number of path sub-operations for vector paths (helps distinguish complex curves vs simple lines) */
  complexity?: number;
}

export interface ExtractedPage {
  pageNumber: number;
  width: number;
  height: number;
  textItems: PositionedTextItem[];
  lines: TextLine[];
  graphics: GraphicPrimitive[];
}

export interface LoadedPdfDocument {
  doc: pdfjsLib.PDFDocumentProxy;
  numPages: number;
  destroy: () => Promise<void>;
}

/**
 * Resolve PdfInput (file path, URL, Buffer, or Uint8Array) to a Uint8Array.
 */
export async function resolvePdfBytes(input: PdfInput): Promise<Uint8Array> {
  if (input instanceof Uint8Array) {
    // Always copy into a plain Uint8Array because pdfjs-dist detaches/rejects Node Buffers in some paths
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength).slice();
  }
  const asString = input instanceof URL ? input.toString() : input;
  if (/^https?:\/\//i.test(asString)) {
    const res = await fetch(asString, {
      headers: { "User-Agent": "matura-math-kit/0.1.0" },
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch PDF from ${asString}: HTTP ${res.status}`);
    }
    return new Uint8Array(await res.arrayBuffer());
  }
  const buf = fs.readFileSync(asString);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice();
}

/**
 * Open a PDF document using pdfjs-dist in Node.js mode.
 */
export async function loadPdfDocument(input: PdfInput): Promise<LoadedPdfDocument> {
  const data = await resolvePdfBytes(input);
  const loadingTask = pdfjsLib.getDocument({
    data,
    useSystemFonts: true,
    disableFontFace: true,
    isEvalSupported: false,
    verbosity: 0,
  });
  const doc = await loadingTask.promise;
  return {
    doc,
    numPages: doc.numPages,
    destroy: async () => {
      await doc.destroy();
    },
  };
}

type Matrix6 = [number, number, number, number, number, number];

function multiplyMatrix(m1: Matrix6, m2: Matrix6): Matrix6 {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrixToPoint(m: Matrix6, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function transformRect(
  m: Matrix6,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
): BoundingBox {
  const pts = [
    applyMatrixToPoint(m, minX, minY),
    applyMatrixToPoint(m, maxX, minY),
    applyMatrixToPoint(m, minX, maxY),
    applyMatrixToPoint(m, maxX, maxY),
  ];
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [px, py] of pts) {
    if (px < x0) x0 = px;
    if (py < y0) y0 = py;
    if (px > x1) x1 = px;
    if (py > y1) y1 = py;
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

const VISIBLE_PATH_OPS = new Set<number>([
  pdfjsLib.OPS.stroke,
  pdfjsLib.OPS.closeStroke,
  pdfjsLib.OPS.fill,
  pdfjsLib.OPS.eoFill,
  pdfjsLib.OPS.fillStroke,
  pdfjsLib.OPS.eoFillStroke,
  pdfjsLib.OPS.closeFillStroke,
  pdfjsLib.OPS.closeEOFillStroke,
]);

const FILL_PATH_OPS = new Set<number>([
  pdfjsLib.OPS.fill,
  pdfjsLib.OPS.eoFill,
  pdfjsLib.OPS.fillStroke,
  pdfjsLib.OPS.eoFillStroke,
  pdfjsLib.OPS.closeFillStroke,
  pdfjsLib.OPS.closeEOFillStroke,
]);

const IMAGE_OPS = new Set<number>([
  pdfjsLib.OPS.paintImageXObject,
  pdfjsLib.OPS.paintInlineImageXObject,
  pdfjsLib.OPS.paintImageMaskXObject,
  pdfjsLib.OPS.paintImageXObjectRepeat,
  pdfjsLib.OPS.paintSolidColorImageMask,
]);

/**
 * Group positioned text items into horizontal lines, merging superscripts/subscripts
 * and sorting left-to-right within each line.
 */
function groupTextIntoLines(
  pageNumber: number,
  items: PositionedTextItem[],
): TextLine[] {
  const nonEmpty = items.filter((it) => it.str.length > 0);
  if (nonEmpty.length === 0) return [];

  // Sort primarily by baseline/top y, then by x
  const sorted = [...nonEmpty].sort((a, b) => {
    const dy = a.y - b.y;
    if (Math.abs(dy) > 3.5) return dy;
    return a.x - b.x;
  });

  const rawLines: PositionedTextItem[][] = [];
  for (const item of sorted) {
    const lastLine = rawLines[rawLines.length - 1];
    if (!lastLine) {
      rawLines.push([item]);
      continue;
    }
    // Compare against the average center Y of the line (tolerates super/subscripts)
    const lineRef = lastLine[0];
    const tolerance = Math.max(4.5, Math.min(lineRef.fontSize, item.fontSize) * 0.52);
    const sameRow = Math.abs(item.y - lineRef.y) <= tolerance;
    if (sameRow) {
      lastLine.push(item);
    } else {
      rawLines.push([item]);
    }
  }

  return rawLines
    .map((lineItems) => {
      lineItems.sort((a, b) => a.x - b.x);
      let text = "";
      let prevRight = -Infinity;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;

      for (const it of lineItems) {
        if (it.x < minX) minX = it.x;
        if (it.x + it.width > maxX) maxX = it.x + it.width;
        if (it.y < minY) minY = it.y;
        if (it.y + it.height > maxY) maxY = it.y + it.height;

        if (prevRight !== -Infinity) {
          const gap = it.x - prevRight;
          const spaceThreshold = Math.max(1.8, it.fontSize * 0.2);
          if (
            gap > spaceThreshold &&
            !text.endsWith(" ") &&
            !it.str.startsWith(" ")
          ) {
            text += " ";
          }
        }
        text += it.str;
        prevRight = Math.max(prevRight, it.x + it.width);
      }

      return {
        page: pageNumber,
        y: minY,
        bottomY: maxY,
        x: minX,
        rightX: maxX,
        text: text.replace(/\s+/g, " ").trim(),
        items: lineItems,
      };
    })
    .filter((line) => line.text.length > 0)
    .sort((a, b) => a.y - b.y);
}

/**
 * Extract structured text lines and visible graphic primitives (vectors + images)
 * from a single PDF page.
 */
export async function extractPageData(
  doc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  options: { extractGraphics?: boolean } = {},
): Promise<ExtractedPage> {
  const page = await doc.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const vpTransform = viewport.transform as Matrix6;

  const textContent = await page.getTextContent();
  const textItems: PositionedTextItem[] = [];

  for (const rawItem of textContent.items) {
    if (!("str" in rawItem)) continue;
    if (!rawItem.str || rawItem.str.trim().length === 0) continue;

    const tx = multiplyMatrix(vpTransform, rawItem.transform as Matrix6);
    const fontSize = Math.hypot(tx[0], tx[1]) || Math.hypot(tx[2], tx[3]) || 10;
    const height = rawItem.height > 0 ? rawItem.height : fontSize;
    const width = rawItem.width >= 0 ? rawItem.width : 0;

    // tx[5] is the baseline Y in viewport coords; top is baseline - height
    textItems.push({
      str: rawItem.str,
      x: tx[4],
      y: tx[5] - height * 0.85,
      baselineY: tx[5],
      width,
      height,
      fontSize,
      fontName: rawItem.fontName ?? "",
      hasEOL: Boolean(rawItem.hasEOL),
    });
  }

  const lines = groupTextIntoLines(pageNumber, textItems);
  const graphics: GraphicPrimitive[] = [];

  if (options.extractGraphics !== false) {
    const ops = await page.getOperatorList();
    let ctm: Matrix6 = [...vpTransform] as Matrix6;
    const stack: Matrix6[] = [];

    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      const args = ops.argsArray[i];

      if (fn === pdfjsLib.OPS.save) {
        stack.push([...ctm] as Matrix6);
      } else if (fn === pdfjsLib.OPS.restore) {
        const prev = stack.pop();
        if (prev) ctm = prev;
      } else if (fn === pdfjsLib.OPS.transform && Array.isArray(args) && args.length === 6) {
        ctm = multiplyMatrix(ctm, args as Matrix6);
      } else if (fn === pdfjsLib.OPS.constructPath && Array.isArray(args)) {
        const paintOp = args[0] as number;
        if (!VISIBLE_PATH_OPS.has(paintOp)) continue;

        const minMax = args[2] as Float32Array | number[] | undefined;
        if (!minMax || minMax.length < 4) continue;
        const [minX, minY, maxX, maxY] = minMax;
        if (!Number.isFinite(minX) || !Number.isFinite(maxX)) continue;

        const bbox = transformRect(ctm, minX, minY, maxX, maxY);
        const pathData = args[1] as ArrayLike<ArrayLike<number>> | undefined;
        const complexity = pathData && pathData[0] ? pathData[0].length : 1;

        graphics.push({
          kind: "vector",
          bbox,
          isFill: FILL_PATH_OPS.has(paintOp),
          complexity,
        });
      } else if (IMAGE_OPS.has(fn)) {
        const bbox = transformRect(ctm, 0, 0, 1, 1);
        graphics.push({
          kind: "image",
          bbox,
          complexity: 10,
        });
      }
    }
  }

  return {
    pageNumber,
    width: viewport.width,
    height: viewport.height,
    textItems,
    lines,
    graphics,
  };
}
