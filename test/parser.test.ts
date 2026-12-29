import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  getExamSourceById,
  getExamSources,
  loadSourcesCatalog,
  normalizeMathText,
  parseExam,
  serializeExamToJson,
  toLatexFragment,
} from "../src/index.js";

describe("sources.json catalog & indexer", () => {
  it("loads only CKE and OKE exams with valid PDF pairs", () => {
    const catalog = loadSourcesCatalog();
    expect(catalog.subject).toBe("matematyka");
    expect(catalog.level).toBe("podstawowy");
    expect(catalog.exams.length).toBe(catalog.totalExams);
    expect(catalog.exams.length).toBeGreaterThan(100);

    const ids = new Set<string>();
    for (const exam of catalog.exams) {
      expect(ids.has(exam.id)).toBe(false);
      ids.add(exam.id);
      expect(
        exam.publisher === "CKE" || exam.publisher.startsWith("OKE "),
      ).toBe(true);
      expect(exam.examPdf).toMatch(/^https:\/\/.+\.pdf$/);
      expect(exam.answersPdf).toMatch(/^https:\/\/.+\.pdf$/);
    }
  });

  it("filters exams by year, formula, session, and publisher", () => {
    const main2023 = getExamSources({ formula: "2023", session: "main" });
    expect(main2023.length).toBeGreaterThanOrEqual(4);
    expect(main2023.every((e) => e.formula === "2023" && e.session === "main")).toBe(true);

    const exam = getExamSourceById("2025-05-f2023-main");
    expect(exam).toBeDefined();
    expect(exam?.year).toBe(2025);
    expect(exam?.source).toBe("cke.gov.pl");
    expect(exam?.mirrors?.arkuszePl?.examPdf).toContain("arkusze.pl");
  });
});

describe("normalizeMathText & toLatexFragment", () => {
  it("converts Unicode mathematical italic variables and symbols to clean UTF-8", () => {
    expect(normalizeMathText("Funkcja 𝑓(𝑥) = 2𝑥 + 𝛼 oraz 𝜋")).toBe(
      "Funkcja f(x) = 2x + α oraz π",
    );
    expect(normalizeMathText("𝐴𝐵𝐶 i 𝑛")).toBe("ABC i n");
  });

  it("formats math operators, roots, functions, and calligraphic symbols into KaTeX-ready LaTeX", () => {
    expect(toLatexFragment("log_{3} 108 − 2log_{3} 2")).toBe("\\log_{3} 108 - 2\\log_{3} 2");
    expect(toLatexFragment("√3 tg α = 2 sin α")).toBe("\\sqrt{3} \\operatorname{tg} \\alpha = 2 \\sin \\alpha");
    expect(toLatexFragment("(√32 − √2)^{2}")).toBe("(\\sqrt{32} - \\sqrt{2})^{2}");
    expect(toLatexFragment("𝒪")).toBe("\\mathcal{O}");
  });
});

function canReadFile(filePath: string): boolean {
  try {
    fs.accessSync(filePath, fs.constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

const SAMPLES_DIR =
  process.env.MATURA_SAMPLES_DIR ?? path.resolve(process.cwd(), ".cache/pdfs");

const has2025Sample = canReadFile(path.join(SAMPLES_DIR, "2025-05-f2023-main_exam.pdf"));
const hasOtherLocalSamples =
  canReadFile(path.join(SAMPLES_DIR, "2024-05-f2023-main_exam.pdf")) &&
  canReadFile(path.join(SAMPLES_DIR, "2022-05-f2015-main_exam.pdf")) &&
  canReadFile(path.join(SAMPLES_DIR, "2014-05-f2005-main_exam.pdf"));

describe.skipIf(!has2025Sample)("PDF exam parser, math LaTeX reconstruction & figure extractor (May 2025)", () => {
  it("parses Formuła 2023 (May 2025): all 35 tasks, 50 pts, LaTeX math, answers & PNG figures", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "matura-2025-"));
    try {
      const result = await parseExam({
        examPdf: path.join(SAMPLES_DIR, "2025-05-f2023-main_exam.pdf"),
        answersPdf: path.join(SAMPLES_DIR, "2025-05-f2023-main_answers.pdf"),
        outputDir: tmpDir,
        metadata: { id: "2025-05-f2023-main", formula: "2023", year: 2025 },
      });

      expect(result.metadata.taskCount).toBe(35);
      expect(result.metadata.totalPoints).toBe(50);
      expect(result.metadata.figureCount).toBeGreaterThanOrEqual(10);

      // Verify Zadanie 1: square roots & superscript stay inline in LaTeX
      const zad1 = result.tasks.find((t) => t.number === "1");
      expect(zad1?.type).toBe("single_choice");
      expect(zad1?.prompt).toContain("Liczba $(\\sqrt{32} - \\sqrt{2})^{2}$ jest równa");
      expect(zad1?.choices).toHaveLength(4);
      expect(zad1?.choicesAreImages).toBe(false);
      expect(zad1?.answer?.correct).toBe("B");
      expect(zad1?.hasFigures).toBe(false);

      // Verify Zadanie 2: fraction with powers in numerator/denominator & power choices
      const zad2 = result.tasks.find((t) => t.number === "2");
      expect(zad2?.prompt).toContain(
        "Liczba $\\frac{5^{12} + 5^{13} + 5^{14}}{5^{12}}$ jest równa",
      );
      expect(zad2?.choices?.map((c) => c.text)).toEqual([
        "30",
        "31",
        "$5^{12}$",
        "$5^{27}$",
      ]);
      expect(zad2?.answer?.correct).toBe("B");

      // Verify Zadanie 3: logarithm subscripts in prompt and choices
      const zad3 = result.tasks.find((t) => t.number === "3");
      expect(zad3?.prompt).toContain("Liczba $\\log_{3} 108 - 2\\log_{3} 2$ jest równa");
      expect(zad3?.choices?.map((c) => c.text)).toEqual([
        "3",
        "9",
        "$\\log_{3} 104$",
        "$2\\log_{3} 54$",
      ]);

      // Verify Zadanie 4: polynomial exponents
      const zad4 = result.tasks.find((t) => t.number === "4");
      expect(zad4?.prompt).toContain("$(3x + 2)^{2} - (2x - 3)^{2}$");
      expect(zad4?.choices?.[0].text).toBe("$5x^{2} - 5$");

      // Verify Zadanie 8: multiplied rational expressions and 4 fraction choices
      const zad8 = result.tasks.find((t) => t.number === "8");
      expect(zad8?.prompt).toContain(
        "$\\frac{x^{2} + x}{x^{2} + 4x + 4} \\cdot \\frac{x + 2}{x}$",
      );
      expect(zad8?.choices?.map((c) => c.text)).toEqual([
        "$\\frac{x + 2}{4x + 4}$",
        "$\\frac{x + 1}{4x + 5}$",
        "$\\frac{x + 1}{x + 2}$",
        "$\\frac{2x}{x + 2}$",
      ]);

      // Verify Zadanie 11: piecewise function reconstructed as \begin{cases}
      const zad11 = result.tasks.find((t) => t.number === "11");
      expect(zad11?.prompt).toContain("$f(x) = \\begin{cases}");
      expect(zad11?.prompt).toContain("\\text{dla } x \\in [-4, -2]");

      // Verify Zadanie 17 & 18.2: fraction choices with square roots in numerator & denominator
      const zad17 = result.tasks.find((t) => t.number === "17");
      expect(zad17?.choices?.map((c) => c.text)).toEqual([
        "$\\frac{1}{2}$",
        "$\\frac{\\sqrt{2}}{2}$",
        "$\\frac{\\sqrt{3}}{2}$",
        "$\\frac{\\sqrt{3}}{3}$",
      ]);
      const zad18_2 = result.tasks.find((t) => t.number === "18.2");
      expect(zad18_2?.choices?.map((c) => c.text)).toEqual([
        "$\\frac{2}{\\sqrt{13}}$",
        "$\\frac{3}{\\sqrt{13}}$",
        "$\\frac{5}{2\\sqrt{13}}$",
        "$\\frac{4}{5}$",
      ]);

      // Verify Zadanie 28: probability fraction choices
      const zad28 = result.tasks.find((t) => t.number === "28");
      expect(zad28?.choices?.map((c) => c.text)).toEqual([
        "$\\frac{1}{36}$",
        "$\\frac{6}{36}$",
        "$\\frac{11}{36}$",
        "$\\frac{2}{36}$",
      ]);

      // Verify image choices (Zadanie 6: 4 number lines moved onto choices[i].image without "0 1 3 x" text)
      const zad6 = result.tasks.find((t) => t.number === "6");
      expect(zad6?.choicesAreImages).toBe(true);
      expect(zad6?.hasFigures).toBe(false);
      expect(zad6?.figures).toHaveLength(0);
      expect(zad6?.choices).toHaveLength(4);
      for (const ch of zad6!.choices!) {
        expect(ch.text).toBeUndefined();
        expect(ch.image?.id).toBe(`task-6-choice-${ch.label}`);
        expect(fs.existsSync(path.join(tmpDir, ch.image!.filePath!))).toBe(true);
      }

      // Verify True/False task has clean statements, sequence cases, answer, and NO false-positive P/F table figure
      const zad14_2 = result.tasks.find((t) => t.number === "14.2");
      expect(zad14_2?.type).toBe("true_false");
      expect(zad14_2?.sharedContext).toContain("\\begin{cases} a_{1} = 2 \\\\ a_{n+1} = 2a_{n} + 1 \\end{cases}");
      expect(zad14_2?.statements).toHaveLength(2);
      expect(zad14_2?.statements?.[0].text).toBe("Ciąg $(a_{n})$ jest arytmetyczny.");
      expect(zad14_2?.statements?.[1].text).toBe("Ciąg $(a_{n})$ jest geometryczny.");
      expect(zad14_2?.answer?.correct).toBe("FF");
      expect(zad14_2?.hasFigures).toBe(false);

      // Verify shared figure attachment on grouped task (Zadanie 12 -> 12.1, 12.2, 12.3)
      const zad12_1 = result.tasks.find((t) => t.number === "12.1");
      const zad12_2 = result.tasks.find((t) => t.number === "12.2");
      expect(zad12_1?.hasFigures).toBe(true);
      expect(zad12_2?.hasFigures).toBe(true);
      expect(zad12_1?.figures[0].id).toBe(zad12_2?.figures[0].id);

      // Verify geometry figure extraction (Zadanie 20 triangle) writes a real PNG and keeps text choices
      const zad20 = result.tasks.find((t) => t.number === "20");
      expect(zad20?.choicesAreImages).toBe(false);
      expect(zad20?.hasFigures).toBe(true);
      expect(zad20?.figures).toHaveLength(1);
      expect(zad20?.answer?.correct).toBe("B");
      const pngPath = path.join(tmpDir, zad20!.figures[0].filePath!);
      expect(fs.existsSync(pngPath)).toBe(true);
      const header = fs.readFileSync(pngPath).subarray(0, 8);
      // PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
      expect(header.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(
        true,
      );

      // Verify JSON output was written cleanly
      const jsonText = serializeExamToJson(result);
      expect(() => JSON.parse(jsonText)).not.toThrow();
      expect(fs.existsSync(path.join(tmpDir, "2025-05-f2023-main.json"))).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 30000);
});

describe.skipIf(!hasOtherLocalSamples)("PDF exam parser & figure extractor (additional CKE formulas)", () => {

  it("handles 2x2 image choice grids & preserves prompt figures (May 2024)", async () => {
    const res2024 = await parseExam({
      examPdf: path.join(SAMPLES_DIR, "2024-05-f2023-main_exam.pdf"),
      answersPdf: path.join(SAMPLES_DIR, "2024-05-f2023-main_answers.pdf"),
    });

    // Zadanie 1: 2x2 grid of number lines -> 4 individual choice images
    const zad1 = res2024.tasks.find((t) => t.number === "1");
    expect(zad1?.choicesAreImages).toBe(true);
    expect(zad1?.hasFigures).toBe(false);
    expect(zad1?.choices).toHaveLength(4);
    expect(zad1?.choices?.every((c) => c.image && !c.text)).toBe(true);

    // Zadanie 25.2: keeps shared prism in task.figures AND attaches 4 choice prisms on choices[i].image
    const zad25_2 = res2024.tasks.find((t) => t.number === "25.2");
    expect(zad25_2?.choicesAreImages).toBe(true);
    expect(zad25_2?.hasFigures).toBe(true);
    expect(zad25_2?.figures).toHaveLength(1);
    expect(zad25_2?.choices).toHaveLength(4);
    expect(zad25_2?.choices?.every((c) => c.image && !c.text)).toBe(true);
  }, 30000);

  it("parses Formuła 2015 (May 2022) and Formuła 2005 (May 2014)", async () => {
    const res2022 = await parseExam({
      examPdf: path.join(SAMPLES_DIR, "2022-05-f2015-main_exam.pdf"),
      answersPdf: path.join(SAMPLES_DIR, "2022-05-f2015-main_answers.pdf"),
    });
    expect(res2022.metadata.taskCount).toBe(35);
    expect(res2022.metadata.totalPoints).toBe(45);
    expect(res2022.tasks.find((t) => t.number === "17")?.hasFigures).toBe(true);
    expect(res2022.tasks.find((t) => t.number === "35")?.hasFigures).toBe(false);

    const res2014 = await parseExam({
      examPdf: path.join(SAMPLES_DIR, "2014-05-f2005-main_exam.pdf"),
      answersPdf: path.join(SAMPLES_DIR, "2014-05-f2005-main_answers.pdf"),
    });
    expect(res2014.metadata.taskCount).toBe(34);
    expect(res2014.metadata.totalPoints).toBe(50);
    // Pure vector geometry figure in Zadanie 34 extracted cleanly without kratka false positives
    expect(res2014.tasks.find((t) => t.number === "34")?.hasFigures).toBe(true);
    expect(res2014.tasks.find((t) => t.number === "26")?.hasFigures).toBe(false);
    expect(res2014.tasks.find((t) => t.number === "1")?.answer?.correct).toBe("A");
    expect(res2014.tasks.find((t) => t.number === "25")?.answer?.correct).toBe("D");
  }, 30000);
});
