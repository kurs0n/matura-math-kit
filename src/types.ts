export type ExamFormula = "2023" | "2015" | "2005" | "2002";

export type ExamSession = "main" | "additional" | "retake" | "mock" | "sample";

export interface PdfPair {
  examPdf: string;
  answersPdf: string;
}

export interface ExamSource {
  id: string;
  title: string;
  year: number;
  month: number | null;
  formula: ExamFormula;
  session: ExamSession;
  publisher: string;
  source: "cke.gov.pl" | "arkusze.pl";
  examPdf: string;
  answersPdf: string;
  mirrors?: {
    arkuszePl?: PdfPair;
  };
}

export interface SourcesCatalog {
  subject: string;
  level: string;
  updatedAt: string;
  totalExams: number;
  exams: ExamSource[];
}

export interface ExamSourceFilter {
  year?: number;
  fromYear?: number;
  toYear?: number;
  formula?: ExamFormula;
  session?: ExamSession;
  publisher?: string;
}

/**
 * Axis-aligned bounding box in PDF page coordinates (points, origin at top-left).
 */
export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type TaskType =
  | "single_choice"
  | "multiple_choice"
  | "true_false"
  | "dual_choice"
  | "open";

export interface TaskChoice {
  label: string;
  /** Text content of the choice (omitted when the choice is purely an image) */
  text?: string;
  /** Extracted image when this choice is a visual figure (e.g. number line, graph, diagram) */
  image?: ExtractedFigure;
}

export interface TrueFalseStatement {
  text: string;
}

export interface ExtractedFigure {
  /** Deterministic figure ID, e.g. "task-20-fig-1" */
  id: string;
  /** 1-based page number where the figure appears */
  page: number;
  /** Bounding box in PDF points (origin top-left) */
  bbox: BoundingBox;
  /** Pixel width of the rendered PNG */
  widthPx: number;
  /** Pixel height of the rendered PNG */
  heightPx: number;
  /** Path to saved PNG file (relative to outputDir if outputDir is configured) */
  filePath?: string;
  /** Raw PNG bytes when keepBuffers option is true */
  buffer?: Buffer;
}

export interface TaskAnswer {
  /** Correct short answer for Version A (e.g. "B", "PF", "AD", "BC") */
  correct?: string;
  /** Individual choice letters / T-F values when applicable */
  answers?: string[];
  /** Official scoring criteria / model solution excerpt for open or complex tasks */
  scoringCriteria?: string;
  /** Raw extracted section from the official answer key PDF */
  rawText: string;
}

export interface ParsedTask {
  /** Task number string as shown in the exam, e.g. "1", "12.1", "31" */
  number: string;
  /** Parent group number for sub-tasks, e.g. "12" for "12.1" */
  groupNumber?: string;
  /** Shared intro/context text from parent group header (e.g. "Zadanie 12.") */
  sharedContext?: string;
  /** Maximum score in points (e.g. 1, 2, 3, 4, 5) */
  maxPoints: number;
  /** Detected task format */
  type: TaskType;
  /** Cleaned prompt text of the task */
  prompt: string;
  /** Answer options for closed choice tasks (A, B, C, D, ...) */
  choices?: TaskChoice[];
  /** True when answer choices are images (attached on each item in `choices[i].image`) */
  choicesAreImages: boolean;
  /** Statements for True/False (P/F) tasks */
  statements?: TrueFalseStatement[];
  /** 1-based page numbers spanned by this task */
  pages: number[];
  /** True when one or more visual figures/diagrams were extracted for this task */
  hasFigures: boolean;
  /** Extracted visual figures (geometry shapes, graphs, number lines, charts) */
  figures: ExtractedFigure[];
  /** Optional full task snapshot PNG (excluding Brudnopis/grid) */
  snapshot?: ExtractedFigure;
  /** Merged official answer key information, when answers PDF was supplied */
  answer?: TaskAnswer;
  /** Raw text lines before normalization */
  rawText: string;
}

export interface ParsedExamMetadata {
  id?: string;
  title?: string;
  year?: number;
  month?: number | null;
  formula?: ExamFormula;
  session?: ExamSession;
  publisher?: string;
  examCode?: string;
  pageCount: number;
  totalPoints: number;
  taskCount: number;
  figureCount: number;
}

export interface ParsedExam {
  metadata: ParsedExamMetadata;
  tasks: ParsedTask[];
}

export interface ParsedAnswerKey {
  examCode?: string;
  pageCount: number;
  answers: Record<string, TaskAnswer>;
}

export type PdfInput = string | URL | Uint8Array | Buffer;

export interface ParseExamOptions {
  /** Directory to write extracted figure PNGs (and optional snapshots) */
  outputDir?: string;
  /** Subdirectory name for images inside outputDir (default: "images") */
  imagesDirName?: string;
  /** Render scale for PNG extraction (default: 2.5 ≈ 180 DPI) */
  imageScale?: number;
  /** Keep PNG Buffers in memory on ExtractedFigure objects (default: true when outputDir is omitted) */
  keepBuffers?: boolean;
  /** Whether to extract figures/diagrams from tasks (default: true) */
  extractFigures?: boolean;
  /** Also render a full cropped PNG snapshot of each task body (default: false) */
  includeTaskSnapshots?: boolean;
  /** Optional metadata to attach to the parsed exam */
  metadata?: Partial<ParsedExamMetadata>;
}

export interface ParseCompleteExamOptions extends ParseExamOptions {
  /** Path, Buffer, or URL of the exam PDF */
  examPdf: PdfInput;
  /** Optional path, Buffer, or URL of the official answers / Zasady oceniania PDF */
  answersPdf?: PdfInput;
}
