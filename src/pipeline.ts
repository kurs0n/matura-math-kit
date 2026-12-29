import fs from "node:fs";
import path from "node:path";
import type {
  ExamSource,
  ParsedAnswerKey,
  ParsedExam,
  ParseCompleteExamOptions,
  ParseExamOptions,
} from "./types.js";
import { downloadExamPdfs, getExamSourceById } from "./sources.js";
import { parseExamPdf } from "./parsers/exam-parser.js";
import { parseAnswersPdf } from "./parsers/answers-parser.js";

/**
 * Attach parsed official answers from a ParsedAnswerKey onto a ParsedExam.
 */
export function mergeAnswersIntoExam(
  exam: ParsedExam,
  answerKey: ParsedAnswerKey,
): ParsedExam {
  const tasks = exam.tasks.map((task) => {
    const answer = answerKey.answers[task.number];
    return answer ? { ...task, answer } : task;
  });
  return {
    ...exam,
    tasks,
  };
}

/**
 * Serialize a ParsedExam to JSON (stripping binary Buffer fields so JSON stays compact & clean).
 */
export function serializeExamToJson(exam: ParsedExam, pretty = true): string {
  const replacer = (key: string, value: unknown) => {
    if (key === "buffer" && value !== undefined) return undefined;
    return value;
  };
  return JSON.stringify(exam, replacer, pretty ? 2 : 0) + "\n";
}

/**
 * Parse an exam PDF and optionally merge answers from an official Zasady oceniania PDF.
 * If outputDir is provided, saves extracted figure PNGs and writes `<examId|exam>.json`.
 */
export async function parseExam(
  options: ParseCompleteExamOptions,
): Promise<ParsedExam> {
  const exam = await parseExamPdf(options.examPdf, options);

  let finalExam = exam;
  if (options.answersPdf) {
    const answerKey = await parseAnswersPdf(options.answersPdf);
    finalExam = mergeAnswersIntoExam(exam, answerKey);
  }

  if (options.outputDir) {
    fs.mkdirSync(options.outputDir, { recursive: true });
    const jsonName = `${finalExam.metadata.id ?? "exam"}.json`;
    const jsonPath = path.join(options.outputDir, jsonName);
    fs.writeFileSync(jsonPath, serializeExamToJson(finalExam), "utf-8");
  }

  return finalExam;
}

export interface ParseExamByIdOptions extends Omit<ParseExamOptions, "metadata"> {
  /** Directory to cache downloaded PDFs (default: ".cache/pdfs") */
  cacheDir?: string;
  /** Custom path to sources.json */
  sourcesPath?: string;
  /** Also download and merge official answers PDF (default: true) */
  includeAnswers?: boolean;
}

/**
 * Look up an exam in sources.json by ID (e.g. "2025-05-f2023-main"),
 * download its PDFs (with automatic mirror fallback & local caching),
 * parse all tasks + answers, and slice all figure PNGs.
 */
export async function parseExamById(
  examId: string,
  options: ParseExamByIdOptions = {},
): Promise<ParsedExam> {
  const source: ExamSource | undefined = getExamSourceById(examId, options.sourcesPath);
  if (!source) {
    throw new Error(`Exam source not found in sources.json: "${examId}"`);
  }

  const downloaded = await downloadExamPdfs(source, options.cacheDir);
  const includeAnswers = options.includeAnswers ?? true;

  return parseExam({
    ...options,
    examPdf: downloaded.examPdfPath,
    answersPdf: includeAnswers ? downloaded.answersPdfPath : undefined,
    metadata: {
      id: source.id,
      title: source.title,
      year: source.year,
      month: source.month,
      formula: source.formula,
      session: source.session,
      publisher: source.publisher,
    },
  });
}
