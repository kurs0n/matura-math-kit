import fs from "node:fs";
import path from "node:path";
import { createCanvas, type Canvas } from "@napi-rs/canvas";
import type * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import type { BoundingBox, ExtractedFigure } from "../types.js";

/**
 * Renders PDF pages once via pdfjs-dist + @napi-rs/canvas and slices arbitrary
 * bounding boxes into crisp white-background PNGs.
 */
export class PdfPageRenderer {
  private readonly pageCanvasCache = new Map<number, { canvas: Canvas; scale: number }>();

  constructor(
    private readonly doc: pdfjsLib.PDFDocumentProxy,
    private readonly scale: number = 2.5,
  ) {}

  private async getRenderedPageCanvas(pageNumber: number): Promise<Canvas> {
    const cached = this.pageCanvasCache.get(pageNumber);
    if (cached && cached.scale === this.scale) {
      return cached.canvas;
    }

    const page = await this.doc.getPage(pageNumber);
    const viewport = page.getViewport({ scale: this.scale });
    const width = Math.ceil(viewport.width);
    const height = Math.ceil(viewport.height);

    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext("2d");

    // Paint solid white background so transparent PDF regions don't become black/checkerboard
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);

    await page.render({
      // @napi-rs/canvas context is compatible with pdfjs-dist CanvasRenderingContext2D
      canvasContext: ctx as unknown as CanvasRenderingContext2D,
      viewport,
      // pdfjs-dist v5 accepts canvas or canvasContext
      canvas: canvas as unknown as HTMLCanvasElement,
    }).promise;

    // Limit cache size so large PDFs don't hold 30+ full-page canvases in RAM
    if (this.pageCanvasCache.size >= 4) {
      const oldestKey = this.pageCanvasCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.pageCanvasCache.delete(oldestKey);
      }
    }
    this.pageCanvasCache.set(pageNumber, { canvas, scale: this.scale });
    return canvas;
  }

  /**
   * Crop a bounding box (in PDF points, origin top-left) from a page and return a PNG Buffer.
   */
  async cropRegionToPng(
    pageNumber: number,
    bbox: BoundingBox,
  ): Promise<{ buffer: Buffer; widthPx: number; heightPx: number }> {
    const pageCanvas = await this.getRenderedPageCanvas(pageNumber);

    const sx = Math.max(0, Math.floor(bbox.x * this.scale));
    const sy = Math.max(0, Math.floor(bbox.y * this.scale));
    const sw = Math.min(pageCanvas.width - sx, Math.ceil(bbox.width * this.scale));
    const sh = Math.min(pageCanvas.height - sy, Math.ceil(bbox.height * this.scale));

    const widthPx = Math.max(1, sw);
    const heightPx = Math.max(1, sh);

    const outCanvas = createCanvas(widthPx, heightPx);
    const outCtx = outCanvas.getContext("2d");
    outCtx.fillStyle = "#ffffff";
    outCtx.fillRect(0, 0, widthPx, heightPx);
    outCtx.drawImage(pageCanvas, sx, sy, widthPx, heightPx, 0, 0, widthPx, heightPx);

    return {
      buffer: outCanvas.toBuffer("image/png"),
      widthPx,
      heightPx,
    };
  }

  /**
   * Extract a figure region as an ExtractedFigure, optionally writing it to disk.
   */
  async extractFigure(params: {
    id: string;
    pageNumber: number;
    bbox: BoundingBox;
    outputDir?: string;
    imagesDirName?: string;
    keepBuffer?: boolean;
  }): Promise<ExtractedFigure> {
    const { buffer, widthPx, heightPx } = await this.cropRegionToPng(
      params.pageNumber,
      params.bbox,
    );

    let filePath: string | undefined;
    if (params.outputDir) {
      const subDir = params.imagesDirName ?? "images";
      const targetDir = path.join(params.outputDir, subDir);
      fs.mkdirSync(targetDir, { recursive: true });
      const filename = `${params.id}.png`;
      const absPath = path.join(targetDir, filename);
      fs.writeFileSync(absPath, buffer);
      filePath = path.posix.join(subDir, filename);
    }

    const keepBuffer = params.keepBuffer ?? !params.outputDir;

    return {
      id: params.id,
      page: params.pageNumber,
      bbox: {
        x: Math.round(params.bbox.x * 10) / 10,
        y: Math.round(params.bbox.y * 10) / 10,
        width: Math.round(params.bbox.width * 10) / 10,
        height: Math.round(params.bbox.height * 10) / 10,
      },
      widthPx,
      heightPx,
      ...(filePath ? { filePath } : {}),
      ...(keepBuffer ? { buffer } : {}),
    };
  }

  clearCache(): void {
    this.pageCanvasCache.clear();
  }
}
