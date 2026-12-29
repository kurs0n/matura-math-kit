import type {
  BoundingBox,
  ExtractedFigure,
  ParsedExam,
  ParsedExamMetadata,
  ParsedTask,
  ParseExamOptions,
  PdfInput,
  TaskChoice,
  TaskType,
  TrueFalseStatement,
} from "../types.js";
import { computeTaskSnapshotBox, detectFiguresInBand, type VerticalBand } from "../pdf/geometry.js";
import { extractPageData, loadPdfDocument, type ExtractedPage, type TextLine } from "../pdf/loader.js";
import { normalizeMathText, reconstructMathLines } from "../pdf/math.js";
import { PdfPageRenderer } from "../pdf/renderer.js";

export { normalizeMathText };

const TASK_HEADER_RE =
  /^Zadanie\s+(\d+(?:\.\d+)?)\.\s*(?:\(\s*(?:0\s*[–-]\s*(\d+)|(\d+)\s*pkt\.?)\s*\))?/i;

const RUNNING_BOILERPLATE_RE = [
  /^Strona\s+\d+\s+z\s+\d+$/i,
  /^(?:MMAP|EMAP|MMA|MMAU|EMAU)-[A-Z0-9_-]+$/i,
  /^Więcej arkuszy znajdziesz na stronie/i,
  /^Przenieś rozwiązania na kartę odpowiedzi/i,
  /^WYPEŁNIA\s+EGZAMINATOR/i,
  /^Wypełnia$/i,
  /^egzaminator$/i,
  /^Nr\s+zadania(?:\s+\d+\.?)?$/i,
  /^Maks\.\s*liczba\s+pkt(?:\s+\d+)?$/i,
  /^Uzyskana\s+liczba\s+pkt$/i,
  /^KARTA\s+ODPOWIEDZI/i,
  /^BRUDNOPIS\s*\(nie podlega ocenie\)/i,
  /^BRUDNOPIS$/i,
  /^Miejsce na naklejkę/i,
  /^Kod zdającego/i,
  /^PESEL/i,
  /^Liczba punktów$/i,
  /^Egzamin maturalny z matematyki/i,
  /^Poziom podstawowy$/i,
];

function isBoilerplateLine(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  return RUNNING_BOILERPLATE_RE.some((re) => re.test(trimmed));
}

function isBrudnopisStart(text: string): boolean {
  return /^Brudnopis(?:\s*\(.*\))?$/i.test(text.trim());
}

interface RawTaskSegment {
  number: string;
  maxPoints: number | null; // null => shared group intro like "Zadanie 12."
  pageBands: Array<{ page: number; band: VerticalBand }>;
  lines: TextLine[];
}

/**
 * Segment extracted pages into task regions (including grouped parent intros like "Zadanie 12.").
 */
function segmentExamTasks(pages: ExtractedPage[]): {
  examCode?: string;
  segments: RawTaskSegment[];
} {
  let examCode: string | undefined;
  const segments: RawTaskSegment[] = [];
  let current: RawTaskSegment | null = null;
  let stoppedByBrudnopisOnCurrentPage = false;

  for (const page of pages) {
    stoppedByBrudnopisOnCurrentPage = false;

    // Detect exam code from running header (e.g. MMAP-P0_100, EMAP-P0_100, MMA-P1_1P-152)
    if (!examCode) {
      for (const line of page.lines) {
        const m = line.text.match(/\b((?:MMAP|EMAP|MMA)-[A-Z0-9_-]{3,})\b/);
        if (m) {
          examCode = m[1];
          break;
        }
      }
    }

    // Reconstruct math-aware lines (fractions, powers, subscripts, roots, piecewise cases)
    // with left/right examiner scoring strips removed.
    const mathLines = reconstructMathLines(page, { stripExaminerMargins: true });
    const cleanedPageLines = mathLines.map((l) => ({
      line: l,
      text: l.text,
    }));
    const hasTaskHeaderOnPage = cleanedPageLines.some(({ text }) => TASK_HEADER_RE.test(text));
    const isStandaloneScratchOrCard =
      !hasTaskHeaderOnPage &&
      cleanedPageLines.some(({ text }) =>
        /^(?:BRUDNOPIS(?:\s*\(nie podlega ocenie\))?|KARTA\s+ODPOWIEDZI|KARTA\s+ROZWIĄZAŃ)/i.test(text),
      );
    if (isStandaloneScratchOrCard) {
      current = null;
      continue;
    }

    // If a task continues from the previous page and this page has non-boilerplate content
    // before the first Zadanie header, add a band on this page.
    let activeBandOnPage: { page: number; band: VerticalBand } | null = null;
    if (current) {
      const firstHeaderEntry = cleanedPageLines.find(({ text }) => TASK_HEADER_RE.test(text));
      const contentBeforeHeader = cleanedPageLines.filter(
        ({ line, text }) =>
          (!firstHeaderEntry || line.y < firstHeaderEntry.line.y - 2) &&
          text.length > 0 &&
          !isBoilerplateLine(text) &&
          line.y > 45 &&
          line.y < page.height - 55,
      );
      if (contentBeforeHeader.length > 0) {
        const topY = Math.max(48, contentBeforeHeader[0].line.y - 6);
        const bottomY = firstHeaderEntry ? firstHeaderEntry.line.y - 6 : page.height - 55;
        activeBandOnPage = { page: page.pageNumber, band: { topY, bottomY } };
        current.pageBands.push(activeBandOnPage);
      }
    }

    for (const { line, text } of cleanedPageLines) {
      if (!text) continue;

      // Ignore page header/footer running text
      if (line.y < 42 || line.y > page.height - 50) {
        if (!TASK_HEADER_RE.test(text)) continue;
      }

      const headerMatch = text.match(TASK_HEADER_RE);
      if (headerMatch) {
        // Close previous task's band on this page right above the new header
        if (activeBandOnPage) {
          activeBandOnPage.band.bottomY = Math.min(
            activeBandOnPage.band.bottomY,
            line.y - 4,
          );
        }

        const number = headerMatch[1];
        const ptsStr = headerMatch[2] ?? headerMatch[3];
        const maxPoints = ptsStr ? parseInt(ptsStr, 10) : null;

        const newBand: { page: number; band: VerticalBand } = {
          page: page.pageNumber,
          band: {
            topY: Math.max(45, line.bottomY + 1),
            bottomY: page.height - 55,
          },
        };

        current = {
          number,
          maxPoints,
          pageBands: [newBand],
          lines: [],
        };
        segments.push(current);
        activeBandOnPage = newBand;
        stoppedByBrudnopisOnCurrentPage = false;

        // If there is extra prompt text on the same line after "Zadanie X. (0–1)", preserve it
        const remainder = text.slice(headerMatch[0].length).trim();
        if (remainder.length > 0) {
          current.lines.push({ ...line, text: remainder });
        }
        continue;
      }

      if (!current) continue;

      if (isBrudnopisStart(text)) {
        if (activeBandOnPage) {
          activeBandOnPage.band.bottomY = Math.min(
            activeBandOnPage.band.bottomY,
            line.y - 4,
          );
        }
        stoppedByBrudnopisOnCurrentPage = true;
        continue;
      }

      if (stoppedByBrudnopisOnCurrentPage) continue;
      if (isBoilerplateLine(text)) continue;

      current.lines.push({ ...line, text });
    }
  }

  return { examCode, segments };
}

/**
 * Parse choices (A., B., C., D., E., F.), True/False statements, and task type from cleaned lines.
 */
function parseTaskBody(
  rawLines: string[],
  maxPoints: number,
): {
  type: TaskType;
  prompt: string;
  choices?: TaskChoice[];
  statements?: TrueFalseStatement[];
} {
  const fullText = rawLines.join("\n").trim();

  // 1. Detect True/False ("Oceń prawdziwość poniższych zdań. Wybierz P, jeśli zdanie jest prawdziwe, albo F...")
  const isTrueFalse =
    /Oceń prawdziwość/i.test(fullText) ||
    /Wybierz\s+P,\s*jeśli\s+zdanie\s+jest\s+prawdziwe/i.test(fullText);

  if (isTrueFalse) {
    const promptLines: string[] = [];
    const statements: TrueFalseStatement[] = [];
    let seenInstruction = false;
    let currentStmt: string[] = [];

    for (const line of rawLines) {
      if (
        /Oceń prawdziwość|Wybierz\s+P/i.test(line) ||
        (seenInstruction &&
          statements.length === 0 &&
          currentStmt.length === 0 &&
          /^prawdziwe,?\s*albo\s+F\b/i.test(line))
      ) {
        seenInstruction = true;
        promptLines.push(line);
        continue;
      }
      if (!seenInstruction) {
        promptLines.push(line);
        continue;
      }
      // Lines ending with "P F" mark the end (or single-line) of a T/F statement row
      const pfMatch = line.match(/^(.*?)\s+P\s+F\s*$/);
      if (pfMatch) {
        const prefix = pfMatch[1].trim();
        if (prefix) currentStmt.push(prefix);
        if (currentStmt.length > 0) {
          statements.push({ text: currentStmt.join(" ").replace(/\s+/g, " ").trim() });
          currentStmt = [];
        }
      } else if (/^P\s+F$/i.test(line.trim())) {
        if (currentStmt.length > 0) {
          statements.push({ text: currentStmt.join(" ").replace(/\s+/g, " ").trim() });
          currentStmt = [];
        }
      } else {
        currentStmt.push(line);
      }
    }
    if (currentStmt.length > 0) {
      const leftover = currentStmt.join(" ").trim();
      if (leftover.length > 8) {
        statements.push({ text: leftover });
      }
    }

    return {
      type: "true_false",
      prompt: promptLines.join("\n").trim(),
      statements: statements.length > 0 ? statements : undefined,
    };
  }

  // 2. Detect closed choice tasks (A. / B. / C. / D. / E. / F.)
  // Handle both stacked ("A. 2\nB. 3\nC. 4\nD. 5") and inline ("A. 2 B. 3 C. 4 D. 5"),
  // including older PDFs where "A. ... B. ..." appears after prompt text on the same line.
  const choiceStartIndex = rawLines.findIndex(
    (l) => /^A\.(?:\s|$)/.test(l) || (/\sA\.(?:\s|$)/.test(l) && /\sB\.(?:\s|$)/.test(l)),
  );
  const isDualChoiceInstruction =
    /oznaczonych literami\s+A\s+(?:i|oraz)\s+B\s+oraz.*C\s+(?:i|oraz)\s+D/i.test(fullText) ||
    /spośród\s+A\s+albo\s+B.*C\s+albo\s+D/i.test(fullText) ||
    /Wybierz\s+odpowiedź\s+A\s+albo\s+B\s+oraz\s+odpowiedź\s+1/i.test(fullText);
  const isMultipleChoiceInstruction =
    /Wybierz\s+dwie\s+właściwe\s+odpowiedzi/i.test(fullText);

  if (choiceStartIndex >= 0) {
    const promptLines = rawLines.slice(0, choiceStartIndex);
    const choiceRegionLines = [...rawLines.slice(choiceStartIndex)];

    // If "A." started mid-line, move the prefix before "A." into promptLines
    const firstChoiceLine = choiceRegionLines[0];
    if (!/^A\.(?:\s|$)/.test(firstChoiceLine)) {
      const aMatch = firstChoiceLine.match(/\s(A\.(?:\s|$))/);
      if (aMatch && aMatch.index !== undefined) {
        promptLines.push(firstChoiceLine.slice(0, aMatch.index).trim());
        choiceRegionLines[0] = firstChoiceLine.slice(aMatch.index).trim();
      }
    }

    const promptPart = promptLines.join("\n").trim();
    const choices: TaskChoice[] = [];

    const inlineSplitRe = /(?:^|\s)([A-F])\.(?=\s|$)/g;
    let currentChoice: TaskChoice | null = null;
    let lastLabelCode = 0;

    for (const line of choiceRegionLines) {
      const matches = [...line.matchAll(inlineSplitRe)];
      const validMatches: RegExpMatchArray[] = [];
      let simCode = lastLabelCode;
      for (const m of matches) {
        const code = m[1].charCodeAt(0);
        if (simCode === 0) {
          if (m[1] === "A") {
            validMatches.push(m);
            simCode = code;
          }
        } else if (code === simCode + 1) {
          validMatches.push(m);
          simCode = code;
        }
      }

      if (validMatches.length > 0) {
        const firstIdx = validMatches[0].index ?? 0;
        const prefix = line.slice(0, firstIdx).trim();
        if (prefix && currentChoice) {
          currentChoice.text = `${currentChoice.text} ${prefix}`.trim();
        }
        for (let k = 0; k < validMatches.length; k++) {
          const m = validMatches[k];
          const label = m[1];
          const contentStart = (m.index ?? 0) + m[0].length;
          const contentEnd =
            k + 1 < validMatches.length ? (validMatches[k + 1].index ?? line.length) : line.length;
          const chunk = line.slice(contentStart, contentEnd).trim();
          currentChoice = { label, text: chunk };
          choices.push(currentChoice);
          lastLabelCode = label.charCodeAt(0);
        }
      } else if (currentChoice) {
        currentChoice.text = `${currentChoice.text} ${line}`.trim();
      }
    }

    if (choices.length >= 2) {
      let type: TaskType = "single_choice";
      if (isDualChoiceInstruction) {
        type = "dual_choice";
      } else if (isMultipleChoiceInstruction || choices.length >= 5) {
        type = "multiple_choice";
      }
      return {
        type,
        prompt: promptPart,
        choices,
      };
    }
  }

  // Dual choice without explicit "A." prefix on separate lines (e.g. "A / B ... C / D" inline table)
  if (isDualChoiceInstruction) {
    return {
      type: "dual_choice",
      prompt: fullText,
    };
  }

  // Default: open task (typically 0-2, 0-3, 0-4, 0-5 pts, or short-answer fill-in)
  return {
    type: maxPoints >= 2 || !/Wybierz właściwą odpowiedź/i.test(fullText) ? "open" : "single_choice",
    prompt: fullText,
  };
}

interface PositionedChoiceLabel {
  label: string;
  page: number;
  x: number;
  y: number;
  rightX: number;
  bottomY: number;
}

/**
 * Locate exact PDF coordinates of choice labels ("A.", "B.", "C.", "D.", ...) inside a task's page bands.
 */
function findPositionedChoiceLabels(
  choices: TaskChoice[],
  pageBands: Array<{ page: number; band: VerticalBand }>,
  pageMap: Map<number, ExtractedPage>,
): PositionedChoiceLabel[] {
  const wanted = new Set(choices.map((c) => c.label));
  const found: PositionedChoiceLabel[] = [];

  for (const { page, band } of pageBands) {
    const pageData = pageMap.get(page);
    if (!pageData) continue;
    for (const item of pageData.textItems) {
      if (item.y < band.topY - 4 || item.y + item.height > band.bottomY + 6) continue;
      if (item.x < 62 || item.x > pageData.width - 65) continue;
      const m = item.str.trim().match(/^([A-F])\.$/);
      if (m && wanted.has(m[1])) {
        found.push({
          label: m[1],
          page,
          x: item.x,
          y: item.y,
          rightX: item.x + Math.max(item.width, item.fontSize * 0.7),
          bottomY: item.y + item.height,
        });
      }
    }
  }

  // Keep the first occurrence of each label in reading order (page, y, x)
  found.sort((a, b) => a.page - b.page || (Math.abs(a.y - b.y) > 12 ? a.y - b.y : a.x - b.x));
  const unique: PositionedChoiceLabel[] = [];
  const seen = new Set<string>();
  for (const item of found) {
    if (!seen.has(item.label)) {
      seen.add(item.label);
      unique.push(item);
    }
  }
  return unique;
}

/**
 * Split any figure bbox that spans horizontally across multiple same-row choice labels
 * (e.g. side-by-side A and B number lines) and match figures to each choice label.
 */
function matchFiguresToChoices(
  choices: TaskChoice[],
  choiceLabels: PositionedChoiceLabel[],
  candidateFigures: Array<{ page: number; bbox: BoundingBox }>,
  pageBands: Array<{ page: number; band: VerticalBand }>,
  pageMap: Map<number, ExtractedPage>,
): {
  choiceBboxes: Map<string, { page: number; bbox: BoundingBox }>;
  remainingFigures: Array<{ page: number; bbox: BoundingBox }>;
} {
  if (choiceLabels.length < choices.length || candidateFigures.length === 0) {
    return { choiceBboxes: new Map(), remainingFigures: candidateFigures };
  }

  // Group choice labels into horizontal rows per page
  const labelsByPage = new Map<number, PositionedChoiceLabel[]>();
  for (const cl of choiceLabels) {
    const arr = labelsByPage.get(cl.page) ?? [];
    arr.push(cl);
    labelsByPage.set(cl.page, arr);
  }

  // Step 1: Split any wide figure that covers 2+ same-row choice labels horizontally
  const splitFigures: Array<{ page: number; bbox: BoundingBox }> = [];
  for (const fig of candidateFigures) {
    const pageLabels = labelsByPage.get(fig.page) ?? [];
    const overlappingRowLabels = pageLabels
      .filter(
        (cl) =>
          cl.y >= fig.bbox.y - 26 &&
          cl.y <= fig.bbox.y + fig.bbox.height + 8 &&
          cl.x >= fig.bbox.x - 24 &&
          cl.x <= fig.bbox.x + fig.bbox.width + 10,
      )
      .sort((a, b) => a.x - b.x);

    // Check if there are multiple horizontally separated choice labels in the same row
    const distinctCols: PositionedChoiceLabel[] = [];
    for (const cl of overlappingRowLabels) {
      const prev = distinctCols[distinctCols.length - 1];
      if (!prev || (Math.abs(cl.y - prev.y) <= 18 && cl.x - prev.x >= 70)) {
        distinctCols.push(cl);
      }
    }

    if (distinctCols.length >= 2) {
      for (let i = 0; i < distinctCols.length; i++) {
        const leftX = i === 0 ? fig.bbox.x : Math.max(fig.bbox.x, distinctCols[i].x - 6);
        const rightX =
          i + 1 < distinctCols.length
            ? Math.min(fig.bbox.x + fig.bbox.width, distinctCols[i + 1].x - 8)
            : fig.bbox.x + fig.bbox.width;
        if (rightX - leftX >= 30) {
          splitFigures.push({
            page: fig.page,
            bbox: {
              x: leftX,
              y: fig.bbox.y,
              width: rightX - leftX,
              height: fig.bbox.height,
            },
          });
        }
      }
    } else {
      splitFigures.push(fig);
    }
  }

  // Step 2: Compute spatial cell for each choice label and match figures inside it
  const bandBottomByPage = new Map<number, number>();
  for (const pb of pageBands) {
    bandBottomByPage.set(pb.page, Math.max(bandBottomByPage.get(pb.page) ?? 0, pb.band.bottomY));
  }

  const choiceBboxes = new Map<string, { page: number; bbox: BoundingBox }>();
  const usedFigIndices = new Set<number>();

  for (const cl of choiceLabels) {
    const pageLabels = labelsByPage.get(cl.page) ?? [];
    const pageWidth = pageMap.get(cl.page)?.width ?? 595;
    const bandBottom = bandBottomByPage.get(cl.page) ?? 780;

    // Next choice label to the right on the same row
    const rightSibling = pageLabels
      .filter((other) => other.label !== cl.label && Math.abs(other.y - cl.y) <= 18 && other.x > cl.x + 40)
      .sort((a, b) => a.x - b.x)[0];

    // Next choice label row below this one
    const nextRowBelow = pageLabels
      .filter((other) => other.y > cl.y + 18)
      .sort((a, b) => a.y - b.y)[0];

    const cellLeft = cl.x - 12;
    const cellRight = rightSibling ? rightSibling.x - 6 : pageWidth - 52;
    const cellTop = cl.y - 16;
    const cellBottom = nextRowBelow ? nextRowBelow.y - 4 : bandBottom + 6;

    // Find figure whose center falls inside this choice cell
    const matchIdx = splitFigures.findIndex((fig, idx) => {
      if (usedFigIndices.has(idx) || fig.page !== cl.page) return false;
      const cx = fig.bbox.x + fig.bbox.width / 2;
      const cy = fig.bbox.y + fig.bbox.height / 2;
      return cx >= cellLeft && cx <= cellRight && cy >= cellTop && cy <= cellBottom;
    });

    if (matchIdx >= 0) {
      usedFigIndices.add(matchIdx);
      choiceBboxes.set(cl.label, splitFigures[matchIdx]);
    }
  }

  // Only treat as image choices if EVERY choice in the task matched a figure
  if (choiceBboxes.size !== choices.length) {
    return { choiceBboxes: new Map(), remainingFigures: candidateFigures };
  }

  const remainingFigures = splitFigures.filter((_, idx) => !usedFigIndices.has(idx));
  return { choiceBboxes, remainingFigures };
}

/**
 * Parse a Polish Matura Mathematics (basic level) exam PDF into structured JSON tasks
 * and extract visual figures (geometry drawings, graphs, number lines, charts) as PNGs.
 */
export async function parseExamPdf(
  input: PdfInput,
  options: ParseExamOptions = {},
): Promise<ParsedExam> {
  const extractFigures = options.extractFigures ?? true;
  const includeTaskSnapshots = options.includeTaskSnapshots ?? false;
  const imageScale = options.imageScale ?? 2.5;

  const loaded = await loadPdfDocument(input);
  try {
    const pages: ExtractedPage[] = [];
    for (let p = 1; p <= loaded.numPages; p++) {
      pages.push(
        await extractPageData(loaded.doc, p, {
          // Always extract graphics so fraction bars and square-root vincula are reconstructed
          extractGraphics: true,
        }),
      );
    }

    const pageMap = new Map<number, ExtractedPage>();
    for (const p of pages) {
      pageMap.set(p.pageNumber, p);
    }

    const { examCode, segments } = segmentExamTasks(pages);
    const renderer =
      extractFigures || includeTaskSnapshots
        ? new PdfPageRenderer(loaded.doc, imageScale)
        : null;

    // Track shared parent context & shared figures for grouped tasks (e.g. "Zadanie 12." -> "12.1", "12.2")
    const sharedContexts = new Map<
      string,
      { text: string; figures: ExtractedFigure[]; pages: number[] }
    >();

    const tasks: ParsedTask[] = [];
    let totalFigures = 0;

    for (const seg of segments) {
      const cleanedLines = seg.lines.map((l) => l.text);

      // Detect raw figure bounding boxes for this segment before rendering
      const rawCandidateFigures: Array<{ page: number; bbox: BoundingBox }> = [];
      if (extractFigures && renderer) {
        for (const { page, band } of seg.pageBands) {
          const pageData = pageMap.get(page);
          if (!pageData) continue;
          const bboxes: BoundingBox[] = detectFiguresInBand(pageData, band);
          for (const bbox of bboxes) {
            rawCandidateFigures.push({ page, bbox });
          }
        }
      }

      // If this segment has no points (e.g. "Zadanie 12."), render & store as shared context for sub-tasks
      if (seg.maxPoints === null) {
        const sharedFigs: ExtractedFigure[] = [];
        if (renderer) {
          let figIdx = 1;
          for (const cand of rawCandidateFigures) {
            const fig = await renderer.extractFigure({
              id: `task-${seg.number}-shared-fig-${figIdx}`,
              pageNumber: cand.page,
              bbox: cand.bbox,
              outputDir: options.outputDir,
              imagesDirName: options.imagesDirName,
              keepBuffer: options.keepBuffers,
            });
            sharedFigs.push(fig);
            figIdx++;
          }
        }
        sharedContexts.set(seg.number, {
          text: cleanedLines.join("\n").trim(),
          figures: sharedFigs,
          pages: [...new Set(seg.pageBands.map((b) => b.page))],
        });
        totalFigures += sharedFigs.length;
        continue;
      }

      const groupMatch = seg.number.match(/^(\d+)\.\d+$/);
      const groupNumber = groupMatch ? groupMatch[1] : undefined;
      const shared = groupNumber ? sharedContexts.get(groupNumber) : undefined;

      const parsedBody = parseTaskBody(cleanedLines, seg.maxPoints);
      const safeNum = seg.number.replace(/\./g, "_");

      // Check if detected figures in this task actually belong to choices (A, B, C, D as images)
      let choicesAreImages = false;
      let finalChoices = parsedBody.choices;
      let promptFigureCandidates = rawCandidateFigures;

      if (extractFigures && renderer && parsedBody.choices && parsedBody.choices.length >= 2) {
        const choiceLabels = findPositionedChoiceLabels(
          parsedBody.choices,
          seg.pageBands,
          pageMap,
        );
        const { choiceBboxes, remainingFigures } = matchFiguresToChoices(
          parsedBody.choices,
          choiceLabels,
          rawCandidateFigures,
          seg.pageBands,
          pageMap,
        );

        if (choiceBboxes.size === parsedBody.choices.length) {
          choicesAreImages = true;
          promptFigureCandidates = remainingFigures;
          const imageChoices: TaskChoice[] = [];
          for (const ch of parsedBody.choices) {
            const match = choiceBboxes.get(ch.label)!;
            const img = await renderer.extractFigure({
              id: `task-${safeNum}-choice-${ch.label}`,
              pageNumber: match.page,
              bbox: match.bbox,
              outputDir: options.outputDir,
              imagesDirName: options.imagesDirName,
              keepBuffer: options.keepBuffers,
            });
            imageChoices.push({
              label: ch.label,
              image: img,
            });
            totalFigures++;
          }
          finalChoices = imageChoices;
        }
      }

      // Render remaining task-own prompt figures
      const segFigures: ExtractedFigure[] = [];
      if (extractFigures && renderer) {
        let figIdx = 1;
        for (const cand of promptFigureCandidates) {
          const fig = await renderer.extractFigure({
            id: `task-${safeNum}-fig-${figIdx}`,
            pageNumber: cand.page,
            bbox: cand.bbox,
            outputDir: options.outputDir,
            imagesDirName: options.imagesDirName,
            keepBuffer: options.keepBuffers,
          });
          segFigures.push(fig);
          figIdx++;
        }
      }

      // Combine shared group figures (if any) with task-specific prompt figures
      const combinedFigures: ExtractedFigure[] = [
        ...(shared ? shared.figures : []),
        ...segFigures,
      ];
      totalFigures += segFigures.length;

      // Optional full task snapshot PNG (from primary page band of the task)
      let snapshot: ExtractedFigure | undefined;
      if (includeTaskSnapshots && renderer && seg.pageBands.length > 0) {
        const primaryBand = seg.pageBands[0];
        const pageData = pageMap.get(primaryBand.page);
        if (pageData) {
          const snapBox = computeTaskSnapshotBox(pageData, primaryBand.band);
          if (snapBox) {
            snapshot = await renderer.extractFigure({
              id: `task-${safeNum}-snapshot`,
              pageNumber: primaryBand.page,
              bbox: snapBox,
              outputDir: options.outputDir,
              imagesDirName: options.imagesDirName,
              keepBuffer: options.keepBuffers,
            });
          }
        }
      }

      const taskPages = [...new Set(seg.pageBands.map((b) => b.page))];

      tasks.push({
        number: seg.number,
        ...(groupNumber ? { groupNumber } : {}),
        ...(shared && shared.text ? { sharedContext: shared.text } : {}),
        maxPoints: seg.maxPoints,
        type: parsedBody.type,
        prompt: parsedBody.prompt,
        ...(finalChoices ? { choices: finalChoices } : {}),
        choicesAreImages,
        ...(parsedBody.statements ? { statements: parsedBody.statements } : {}),
        pages: taskPages,
        hasFigures: combinedFigures.length > 0,
        figures: combinedFigures,
        ...(snapshot ? { snapshot } : {}),
        rawText: cleanedLines.join("\n"),
      });
    }

    renderer?.clearCache();

    const totalPoints = tasks.reduce((sum, t) => sum + t.maxPoints, 0);
    const metadata: ParsedExamMetadata = {
      ...options.metadata,
      ...(examCode ? { examCode } : {}),
      pageCount: loaded.numPages,
      totalPoints,
      taskCount: tasks.length,
      figureCount: totalFigures,
    };

    return { metadata, tasks };
  } finally {
    await loaded.destroy();
  }
}
