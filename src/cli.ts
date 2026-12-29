#!/usr/bin/env node
import path from "node:path";
import { getExamSources } from "./sources.js";
import { parseExam, parseExamById, serializeExamToJson } from "./pipeline.js";
import type { ExamFormula, ExamSession } from "./types.js";

function printHelp(): void {
  console.log(`matura-math-kit CLI

Usage:
  matura-math-kit list [--year <YYYY>] [--formula <2023|2015|2005|2002>] [--session <main|additional|retake|mock|sample>]
  matura-math-kit parse --id <exam-id> [--out <dir>] [--scale <number>] [--snapshots] [--no-answers]
  matura-math-kit parse --pdf <path-or-url> [--answers <path-or-url>] [--out <dir>] [--scale <number>] [--snapshots]

Examples:
  matura-math-kit list --formula 2023 --session main
  matura-math-kit parse --id 2025-05-f2023-main --out ./out/2025-05
  matura-math-kit parse --pdf ./exam.pdf --answers ./answers.pdf --out ./out/custom
`);
}

function getArg(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) {
    return args[idx + 1];
  }
  return undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === "--help" || cmd === "-h") {
    printHelp();
    return;
  }

  if (cmd === "list") {
    const yearStr = getArg(args, "--year");
    const formula = getArg(args, "--formula") as ExamFormula | undefined;
    const session = getArg(args, "--session") as ExamSession | undefined;
    const publisher = getArg(args, "--publisher");

    const exams = getExamSources({
      year: yearStr ? Number(yearStr) : undefined,
      formula,
      session,
      publisher,
    });

    console.log(`Found ${exams.length} exams:\n`);
    for (const exam of exams) {
      console.log(
        `${exam.id.padEnd(36)} | f${exam.formula} | ${exam.session.padEnd(10)} | ${exam.publisher.padEnd(12)} | ${exam.title}`,
      );
    }
    return;
  }

  if (cmd === "parse") {
    const id = getArg(args, "--id");
    const pdfPath = getArg(args, "--pdf");
    const answersPath = getArg(args, "--answers");
    const outDir = getArg(args, "--out");
    const scaleStr = getArg(args, "--scale");
    const includeTaskSnapshots = args.includes("--snapshots");
    const includeAnswers = !args.includes("--no-answers");
    const imageScale = scaleStr ? Number(scaleStr) : 2.5;

    if (!id && !pdfPath) {
      console.error("Error: Provide either --id <exam-id> or --pdf <path-or-url>.");
      process.exitCode = 1;
      return;
    }

    const result = id
      ? await parseExamById(id, {
          outputDir: outDir ? path.resolve(outDir) : undefined,
          imageScale,
          includeTaskSnapshots,
          includeAnswers,
          keepBuffers: false,
        })
      : await parseExam({
          examPdf: pdfPath!,
          answersPdf: answersPath,
          outputDir: outDir ? path.resolve(outDir) : undefined,
          imageScale,
          includeTaskSnapshots,
          keepBuffers: false,
        });

    if (outDir) {
      console.log(
        `Parsed ${result.metadata.taskCount} tasks (${result.metadata.totalPoints} pts, ${result.metadata.figureCount} figures) -> ${path.resolve(outDir)}`,
      );
    } else {
      process.stdout.write(serializeExamToJson(result));
    }
    return;
  }

  console.error(`Unknown command: "${cmd}"`);
  printHelp();
  process.exitCode = 1;
}

main().catch((err) => {
  console.error((err as Error).message);
  process.exitCode = 1;
});
