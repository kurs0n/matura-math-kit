import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ExamSource, ExamSourceFilter, SourcesCatalog } from "./types.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Resolve the bundled sources.json file path (works from both src/ and dist/).
 */
export function getDefaultSourcesPath(): string {
  const candidates = [
    path.resolve(__dirname, "../sources.json"),
    path.resolve(__dirname, "../../sources.json"),
    path.resolve(process.cwd(), "sources.json"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(
    `Could not locate sources.json. Checked: ${candidates.join(", ")}`,
  );
}

/**
 * Load the full Matura math sources catalog from sources.json.
 */
export function loadSourcesCatalog(
  sourcesPath: string = getDefaultSourcesPath(),
): SourcesCatalog {
  const raw = fs.readFileSync(sourcesPath, "utf-8");
  return JSON.parse(raw) as SourcesCatalog;
}

/**
 * Query exam sources with optional filtering by year, formula, session, or publisher.
 */
export function getExamSources(
  filter: ExamSourceFilter = {},
  sourcesPath?: string,
): ExamSource[] {
  const catalog = loadSourcesCatalog(sourcesPath);
  return catalog.exams.filter((exam) => {
    if (filter.year !== undefined && exam.year !== filter.year) return false;
    if (filter.fromYear !== undefined && exam.year < filter.fromYear) return false;
    if (filter.toYear !== undefined && exam.year > filter.toYear) return false;
    if (filter.formula !== undefined && exam.formula !== filter.formula) return false;
    if (filter.session !== undefined && exam.session !== filter.session) return false;
    if (
      filter.publisher !== undefined &&
      exam.publisher.toLowerCase() !== filter.publisher.toLowerCase()
    ) {
      return false;
    }
    return true;
  });
}

/**
 * Find a single exam source by its deterministic ID (e.g. "2025-05-f2023-main").
 */
export function getExamSourceById(
  id: string,
  sourcesPath?: string,
): ExamSource | undefined {
  const catalog = loadSourcesCatalog(sourcesPath);
  return catalog.exams.find((exam) => exam.id === id);
}

async function fetchPdfBuffer(urls: string[]): Promise<Buffer> {
  const errors: string[] = [];
  for (const url of urls) {
    try {
      const response = await fetch(url, {
        headers: {
          "User-Agent": "matura-math-kit/0.1.0 (+https://github.com/matura-math-kit)",
        },
      });
      if (!response.ok) {
        errors.push(`${url} -> HTTP ${response.status}`);
        continue;
      }
      const buf = Buffer.from(await response.arrayBuffer());
      if (buf.subarray(0, 5).toString("ascii") !== "%PDF-") {
        errors.push(`${url} -> not a valid PDF payload`);
        continue;
      }
      return buf;
    } catch (err) {
      errors.push(`${url} -> ${(err as Error).message}`);
    }
  }
  throw new Error(`Failed to download PDF from all sources:\n${errors.join("\n")}`);
}

export interface DownloadedExamFiles {
  exam: ExamSource;
  examPdfPath: string;
  answersPdfPath: string;
}

/**
 * Download (or load from local cache) both the exam PDF and answers PDF for an ExamSource.
 * Automatically falls back to mirrors.arkuszePl if cke.gov.pl fails.
 */
export async function downloadExamPdfs(
  exam: ExamSource,
  cacheDir: string = path.resolve(process.cwd(), ".cache/pdfs"),
): Promise<DownloadedExamFiles> {
  fs.mkdirSync(cacheDir, { recursive: true });
  const examPdfPath = path.join(cacheDir, `${exam.id}_exam.pdf`);
  const answersPdfPath = path.join(cacheDir, `${exam.id}_answers.pdf`);

  if (!fs.existsSync(examPdfPath)) {
    const urls = [exam.examPdf];
    if (exam.mirrors?.arkuszePl?.examPdf) {
      urls.push(exam.mirrors.arkuszePl.examPdf);
    }
    const buf = await fetchPdfBuffer(urls);
    fs.writeFileSync(examPdfPath, buf);
  }

  if (!fs.existsSync(answersPdfPath)) {
    const urls = [exam.answersPdf];
    if (exam.mirrors?.arkuszePl?.answersPdf) {
      urls.push(exam.mirrors.arkuszePl.answersPdf);
    }
    const buf = await fetchPdfBuffer(urls);
    fs.writeFileSync(answersPdfPath, buf);
  }

  return { exam, examPdfPath, answersPdfPath };
}
