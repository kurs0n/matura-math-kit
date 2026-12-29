export type {
  BoundingBox,
  ExamFormula,
  ExamSession,
  ExamSource,
  ExamSourceFilter,
  ExtractedFigure,
  ParsedAnswerKey,
  ParsedExam,
  ParsedExamMetadata,
  ParsedTask,
  ParseCompleteExamOptions,
  ParseExamOptions,
  PdfInput,
  PdfPair,
  SourcesCatalog,
  TaskAnswer,
  TaskChoice,
  TaskType,
  TrueFalseStatement,
} from "./types.js";

export {
  downloadExamPdfs,
  getDefaultSourcesPath,
  getExamSourceById,
  getExamSources,
  loadSourcesCatalog,
  type DownloadedExamFiles,
} from "./sources.js";

export { normalizeMathText, parseExamPdf } from "./parsers/exam-parser.js";
export { reconstructMathLines, toLatexFragment } from "./pdf/math.js";
export { parseAnswersPdf } from "./parsers/answers-parser.js";

export {
  mergeAnswersIntoExam,
  parseExam,
  parseExamById,
  serializeExamToJson,
  type ParseExamByIdOptions,
} from "./pipeline.js";
