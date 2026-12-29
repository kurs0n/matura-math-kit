import type { ParsedAnswerKey, PdfInput, TaskAnswer } from "../types.js";
import { extractPageData, loadPdfDocument } from "../pdf/loader.js";
import { normalizeMathText, reconstructMathLines } from "../pdf/math.js";

const ANSWER_TASK_HEADER_RE =
  /^Zadanie\s+(\d+(?:\.\d+)?)\.\s*(?:\(\s*(?:0\s*[–-]\s*\d+|\d+\s*pkt\.?)\s*\))?/i;

const SHORT_ANSWER_TOKEN_RE =
  /^(?:[A-F]{1,2}|[A-F][1-4]|[PF]{1,3}|[A-F]\s*,\s*[A-F]|[A-F]\s+[A-F]|[PF]\s+[PF])$/;

/**
 * Extract the Version A short answer from a task section in CKE Zasady oceniania.
 * Supports:
 * - Formuła 2023 & 2021–2024 Formuła 2015:
 *     "Rozwiązanie / Wersja A / Wersja B / B / D" or "Rozwiązanie – wersja A / ... / B / C"
 * - Formuła 2015 (2015–2020) & Formuła 2005 (2005–2014):
 *     Table row ending with Version A and Version B answer tokens (e.g. "... (II.1.d) B C")
 * - True/False ("P F" or "PF" / "FP" / "PP" / "FF")
 * - Dual-choice ("AD", "BC", "A i D")
 */
function extractTaskAnswerFromLines(lines: string[]): TaskAnswer {
  const cleanedLines = lines.map((l) => normalizeMathText(l)).filter(Boolean);
  const rawText = cleanedLines.join("\n");

  // Extract scoring criteria block if present
  const scoringIdx = cleanedLines.findIndex((l) =>
    /^(?:Zasady oceniania|Schemat punktowania|Kryteria oceniania|Przykładowe.*rozwiązanie)/i.test(l),
  );
  const scoringCriteria =
    scoringIdx >= 0 ? cleanedLines.slice(scoringIdx).join("\n").trim() : undefined;

  // Strategy 1: Explicit "Rozwiązanie" section (Formuła 2023 & modern Formuła 2015)
  const solutionIdx = cleanedLines.findIndex((l) =>
    /^Rozwiązanie(?:\s*[–-]\s*wersja\s*A(?:\s+Rozwiązanie\s*[–-]\s*wersja\s*B)?)?$/i.test(l),
  );
  if (solutionIdx >= 0) {
    const after = cleanedLines.slice(solutionIdx + 1, solutionIdx + 10);

    // Filter out column header lines like "Wersja A Wersja B", "Wersja A", "Rozwiązanie – wersja A"
    const filtered = after.filter(
      (l) =>
        !/^(?:Wersja\s*[AB](?:\s+Wersja\s*[AB])?|Rozwiązanie\s*[–-]\s*wersja\s*[AB](?:\s+Rozwiązanie\s*[–-]\s*wersja\s*[AB])?|Wersja\s+arkusza\s*[AB](?:\s+Wersja\s+arkusza\s*[AB])?)$/i.test(
          l,
        ),
    );

    if (filtered.length > 0) {
      const first = filtered[0].trim();

      // Case: "B D" (Version A = B, Version B = D on the same line)
      const abPair = first.match(/^([A-F])\s+([A-F])$/);
      if (abPair) {
        return {
          correct: abPair[1],
          answers: [abPair[1]],
          scoringCriteria,
          rawText,
        };
      }

      // Case: dual choice pair like "AC BD", "AD BC", or "B2 A2" (A/B + 1/2/3)
      const dualPair = first.match(/^([A-F][A-F1-4])\s+([A-F][A-F1-4])$/);
      if (dualPair) {
        return {
          correct: dualPair[1],
          answers: dualPair[1].split(""),
          scoringCriteria,
          rawText,
        };
      }

      // Case: True/False pair like "PF FP" or "FF FF" or "PP PP"
      const pfPair = first.match(/^([PF]{2,3})\s+([PF]{2,3})$/);
      if (pfPair) {
        return {
          correct: pfPair[1],
          answers: pfPair[1].split(""),
          scoringCriteria,
          rawText,
        };
      }

      // Case: single choice / dual choice / T-F on its own line (Version A is first!)
      if (SHORT_ANSWER_TOKEN_RE.test(first)) {
        const normalized = first.replace(/[\s,]+/g, "");
        return {
          correct: normalized,
          answers: normalized.split(""),
          scoringCriteria,
          rawText,
        };
      }

      // Case: True/False statements in two rows: e.g. "1. P" / "2. F" or "P" then "F"
      const pfRows = filtered
        .slice(0, 4)
        .map((l) => l.match(/^(?:\d+\.\s*)?([PF])(?:\s+[PF])?$/)?.[1])
        .filter((x): x is string => Boolean(x));
      if (pfRows.length >= 2) {
        return {
          correct: pfRows.join(""),
          answers: pfRows,
          scoringCriteria,
          rawText,
        };
      }
    }
  }

  // Strategy 2: Older CKE table format (2005–2019), where Version A & B letters appear at the end of a table row
  // e.g. "i interpretowanie w obliczeniach (II.1.d) B C" or standalone lines "B", "C"
  if (cleanedLines.length <= 18 && !/Przykładowe.*rozwiązanie/i.test(rawText)) {
    for (const line of cleanedLines) {
      if (/(?:Wersja|arkusza|Poprawna odpowiedź|Obszar standardów)/i.test(line)) continue;
      if (/^[A-F]\s+[A-F]$/.test(line)) {
        const [ansA] = line.split(/\s+/);
        return { correct: ansA, answers: [ansA], scoringCriteria, rawText };
      }
      const rowEndPair = line.match(/\s([A-F])\s+([A-F])$/);
      if (rowEndPair) {
        return {
          correct: rowEndPair[1],
          answers: [rowEndPair[1]],
          scoringCriteria,
          rawText,
        };
      }
    }
    const tail = cleanedLines.slice(-4);
    const lastLine = tail[tail.length - 1] ?? "";
    const prevLine = tail[tail.length - 2] ?? "";
    if (/^[A-F]$/.test(prevLine) && /^[A-F]$/.test(lastLine)) {
      return {
        correct: prevLine,
        answers: [prevLine],
        scoringCriteria,
        rawText,
      };
    }
  }

  // Strategy 3: Open task (no single-letter answer; keep scoringCriteria & rawText)
  return {
    scoringCriteria: scoringCriteria ?? rawText,
    rawText,
  };
}

/**
 * Parse a CKE official answer key ("Zasady oceniania" / "Rozwiązania zadań") PDF
 * into a map of task number -> TaskAnswer.
 */
export async function parseAnswersPdf(input: PdfInput): Promise<ParsedAnswerKey> {
  const loaded = await loadPdfDocument(input);
  try {
    let examCode: string | undefined;
    const sections = new Map<string, string[]>();
    let currentTaskNumber: string | null = null;

    for (let p = 1; p <= loaded.numPages; p++) {
      const page = await extractPageData(loaded.doc, p, { extractGraphics: true });
      const lines = reconstructMathLines(page, { stripExaminerMargins: false });

      for (const line of lines) {
        const text = line.text;
        if (!text) continue;

        if (!examCode) {
          const codeMatch = text.match(/\b((?:MMAP|EMAP|MMA)-[A-Z0-9_-]{3,})\b/);
          if (codeMatch) examCode = codeMatch[1];
        }

        // Skip running headers/footers on answer key pages
        if (
          /^Strona\s+\d+\s+z\s+\d+$/i.test(text) ||
          /^Egzamin maturalny z matematyki/i.test(text) ||
          /^Zasady oceniania rozwiązań zadań$/i.test(text) ||
          /^Kryteria oceniania odpowiedzi/i.test(text) ||
          /^\d+$/.test(text)
        ) {
          continue;
        }

        const m = text.match(ANSWER_TASK_HEADER_RE);
        if (m) {
          currentTaskNumber = m[1];
          if (!sections.has(currentTaskNumber)) {
            sections.set(currentTaskNumber, []);
          }
          const remainder = text.slice(m[0].length).trim();
          if (remainder) {
            sections.get(currentTaskNumber)!.push(remainder);
          }
          continue;
        }

        if (currentTaskNumber) {
          sections.get(currentTaskNumber)!.push(text);
        }
      }
    }

    const answers: Record<string, TaskAnswer> = {};
    for (const [taskNumber, lines] of sections.entries()) {
      answers[taskNumber] = extractTaskAnswerFromLines(lines);
    }

    return {
      ...(examCode ? { examCode } : {}),
      pageCount: loaded.numPages,
      answers,
    };
  } finally {
    await loaded.destroy();
  }
}
