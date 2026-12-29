# matura-math-kit

TypeScript library toolkit for indexing, parsing, and slicing Polish matura math (basic level) PDFs into quiz-ready JSON and cropped figure PNGs.

## Features

- **Curated CKE / OKE catalog (`sources.json`)** — 104 verified Polish basic-level math Matura exams (2002–2026) with official `cke.gov.pl` links, `arkusze.pl` mirrors, and answer keys (`Zasady oceniania`).
- **Multi-formula PDF task parser** — supports Formuła 2023, Formuła 2015, and Formuła 2005/2002:
  - Extracts task numbers, max points, grouped task contexts (`Zadanie 12.` → `12.1`, `12.2`), prompts, choices (`A–F`), and True/False (`P/F`) statements.
  - Normalizes Unicode math italic symbols (`𝑥`, `𝐴`, `𝛼`, `𝜋`) to clean UTF-8.
- **Automatic vector & raster figure extraction** — detects geometric figures, coordinate-plane graphs, number lines, charts, and 3D solids (even when drawn purely with PDF vector paths + label images), filters out student scratchpad grids (`Brudnopis` / `kratka`), P/F tables, and examiner margin boxes, and slices crisp high-DPI PNGs.
- **Official answer key merger** — parses CKE `Zasady oceniania` PDFs and merges Version A answers and scoring criteria into each task.

## Installation

```bash
npm install
npm run build
```

## Library Usage

```ts
import {
  getExamSources,
  parseExam,
  parseExamById,
} from "matura-math-kit";

// 1. Query sources.json catalog
const mainExams = getExamSources({ formula: "2023", session: "main" });

// 2. Download (with cache + mirror fallback), parse & slice by catalog ID
const parsed = await parseExamById("2025-05-f2023-main", {
  outputDir: "./out/2025-05",
  imageScale: 2.5, // ~180 DPI PNGs
});

// 3. Or parse any local PDF file / Buffer / URL directly
const custom = await parseExam({
  examPdf: "./exam.pdf",
  answersPdf: "./answers.pdf",
  outputDir: "./out/custom",
  extractFigures: true,
  includeTaskSnapshots: false, // set true to also slice full task cards
});

console.log(custom.metadata);
for (const task of custom.tasks) {
  if (task.hasFigures) {
    console.log(`Zadanie ${task.number}:`, task.figures.map((f) => f.filePath));
  }
}
```

## CLI Usage

```bash
# List exams from sources.json
npm run cli -- list --formula 2023 --session main

# Download, parse, and slice an exam by ID into JSON + PNG figures
npm run cli -- parse --id 2025-05-f2023-main --out ./out/2025-05

# Parse local PDF files directly
npm run cli -- parse --pdf ./exam.pdf --answers ./answers.pdf --out ./out/custom
```

## Output JSON Structure

```json
{
  "metadata": {
    "id": "2025-05-f2023-main",
    "examCode": "MMAP-P0-100-2505",
    "pageCount": 32,
    "totalPoints": 50,
    "taskCount": 35,
    "figureCount": 12
  },
  "tasks": [
    {
      "number": "20",
      "maxPoints": 1,
      "type": "single_choice",
      "prompt": "W trójkącie równoramiennym ABC dane są: |AC| = |BC| = 4 i |AB| = 3...",
      "choicesAreImages": false,
      "choices": [
        { "label": "A", "text": "2" },
        { "label": "B", "text": "2,25" },
        { "label": "C", "text": "2,5" },
        { "label": "D", "text": "3" }
      ],
      "pages": [20],
      "hasFigures": true,
      "figures": [
        {
          "id": "task-20-fig-1",
          "page": 20,
          "bbox": { "x": 216.6, "y": 140.0, "width": 153.9, "height": 189.9 },
          "widthPx": 385,
          "heightPx": 475,
          "filePath": "images/task-20-fig-1.png"
        }
      ],
      "answer": {
        "correct": "B",
        "answers": ["B"]
      }
    }
  ]
}
```
