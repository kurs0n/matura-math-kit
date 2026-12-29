import type { BoundingBox } from "../types.js";
import type { ExtractedPage, GraphicPrimitive, PositionedTextItem, TextLine } from "./loader.js";

/**
 * Normalize Unicode Mathematical Alphanumeric Symbols (e.g. 𝑥 -> x, 𝐴 -> A, 𝛼 -> α)
 * and PDF ligatures/spacing artifacts into clean standard UTF-8 text.
 */
export function normalizeMathText(input: string): string {
  let out = "";
  for (const ch of input) {
    const cp = ch.codePointAt(0)!;
    // Mathematical Bold / Italic / Bold Italic / Sans-Serif uppercase A-Z
    if (cp >= 0x1d400 && cp <= 0x1d419) {
      out += String.fromCharCode(65 + (cp - 0x1d400));
    } else if (cp >= 0x1d41a && cp <= 0x1d433) {
      out += String.fromCharCode(97 + (cp - 0x1d41a));
    } else if (cp >= 0x1d434 && cp <= 0x1d44d) {
      out += String.fromCharCode(65 + (cp - 0x1d434));
    } else if (cp >= 0x1d44e && cp <= 0x1d467) {
      out += String.fromCharCode(97 + (cp - 0x1d44e));
    } else if (cp >= 0x1d468 && cp <= 0x1d481) {
      out += String.fromCharCode(65 + (cp - 0x1d468));
    } else if (cp >= 0x1d482 && cp <= 0x1d49b) {
      out += String.fromCharCode(97 + (cp - 0x1d482));
    } else if (cp >= 0x1d5a0 && cp <= 0x1d5b9) {
      out += String.fromCharCode(65 + (cp - 0x1d5a0));
    } else if (cp >= 0x1d5ba && cp <= 0x1d5d3) {
      out += String.fromCharCode(97 + (cp - 0x1d5ba));
    } else if (cp === 0x210e) {
      // Planck constant h (used as italic h in math fonts)
      out += "h";
    } else if (cp >= 0x1d6fc && cp <= 0x1d714) {
      // Mathematical Italic small Greek alpha..omega (α = 0x03B1)
      out += String.fromCodePoint(0x03b1 + (cp - 0x1d6fc));
    } else if (cp >= 0x1d6e2 && cp <= 0x1d6fa) {
      // Mathematical Italic capital Greek Alpha..Omega (Α = 0x0391)
      out += String.fromCodePoint(0x0391 + (cp - 0x1d6e2));
    } else if (cp >= 0x1d7ce && cp <= 0x1d7d7) {
      // Mathematical Bold digits 0-9
      out += String.fromCharCode(48 + (cp - 0x1d7ce));
    } else if (cp === 0xf02d) {
      // Symbol-font private use minus sign (2014 PDFs)
      out += "−";
    } else if (cp === 0xf03d) {
      out += "=";
    } else if (cp === 0xf02b) {
      out += "+";
    } else if (cp === 0xf0b4 || cp === 0xf0d7) {
      out += "·";
    } else if (cp === 0xf0a3) {
      out += "≤";
    } else if (cp === 0xf0b3) {
      out += "≥";
    } else if (cp === 0xf0b9) {
      out += "≠";
    } else if (cp === 0xf070) {
      out += "π";
    } else if (cp === 0xf061) {
      out += "α";
    } else if (cp === 0xf062) {
      out += "β";
    } else if (cp === 0xf067) {
      out += "γ";
    } else if (cp === 0xf0b0) {
      out += "°";
    } else if (cp === 0x00a0) {
      out += " ";
    } else {
      out += ch;
    }
  }
  return out.replace(/[ \t]+/g, " ").trim();
}

const MATH_SCRIPT_UPPER: Record<number, string> = {
  0x1d49c: "A",
  0x212c: "B",
  0x1d49e: "C",
  0x1d49f: "D",
  0x2130: "E",
  0x2131: "F",
  0x1d4a2: "G",
  0x210b: "H",
  0x2110: "I",
  0x1d4a5: "J",
  0x1d4a6: "K",
  0x2112: "L",
  0x2133: "M",
  0x1d4a9: "N",
  0x1d4aa: "O",
  0x1d4ab: "P",
  0x1d4ac: "Q",
  0x211b: "R",
  0x1d4ae: "S",
  0x1d4af: "T",
  0x1d4b0: "U",
  0x1d4b1: "V",
  0x1d4b2: "W",
  0x1d4b3: "X",
  0x1d4b4: "Y",
  0x1d4b5: "Z",
};

const MATH_FUNCTIONS = new Set([
  "log",
  "ln",
  "lg",
  "sin",
  "cos",
  "tg",
  "ctg",
  "tan",
  "cot",
  "arcsin",
  "arccos",
  "arctg",
  "lim",
  "max",
  "min",
  "exp",
  "det",
  "sgn",
]);

function hasUnicodeMathSymbol(raw: string): boolean {
  for (const ch of raw) {
    const cp = ch.codePointAt(0)!;
    // Mathematical Alphanumeric Symbols (excluding bold digits handled separately)
    if (cp >= 0x1d400 && cp <= 0x1d7cb) return true;
    if (cp === 0x210e || cp === 0x2115 || cp === 0x211a || cp === 0x211d || cp === 0x2124) {
      return true;
    }
    if (MATH_SCRIPT_UPPER[cp]) return true;
    if (
      ch === "√" ||
      ch === "∈" ||
      ch === "∉" ||
      ch === "≤" ||
      ch === "≥" ||
      ch === "≠" ||
      ch === "±" ||
      ch === "·" ||
      ch === "⋅" ||
      ch === "×" ||
      ch === "÷" ||
      ch === "∞" ||
      ch === "≈" ||
      ch === "∡" ||
      ch === "∠" ||
      ch === "⊥" ||
      ch === "∥" ||
      ch === "△" ||
      ch === "α" ||
      ch === "β" ||
      ch === "γ" ||
      ch === "δ" ||
      ch === "π" ||
      ch === "Δ" ||
      ch === "Ω" ||
      ch === "φ"
    ) {
      return true;
    }
    if (cp >= 0xf020 && cp <= 0xf0ff) return true;
  }
  return false;
}

function isPlainNumberText(s: string): boolean {
  return /^[0-9]+(?:[.,][0-9]+)?%?$/.test(s.trim());
}

function isChoiceLabelText(s: string): boolean {
  return /^[A-F]\.$/.test(s.trim());
}

function isTaskHeaderText(s: string): boolean {
  return /^Zadanie\s+\d/i.test(s.trim());
}

function looksLikeMathExpression(norm: string, raw: string): boolean {
  const s = norm.trim();
  if (!s) return false;
  if (isChoiceLabelText(s) || isTaskHeaderText(s)) return false;
  // Pure plain numbers (including bold digits) stay plain text unless combined into math
  if (isPlainNumberText(s)) return false;
  // Plain angles like "50°", "60°", "120°" stay clean plain text unless inside an equation
  if (/^\d+(?:,\d+)?°$/.test(s)) return false;
  // Polish prose words with spaces and no math symbols
  if (hasUnicodeMathSymbol(raw)) return true;
  if (/\\[a-zA-Z]+|[\^_]\{/.test(s)) return true;
  if (/[=<>≤≥≠∈∉±·⋅×÷√∞≈∡∠⊥∥△αβγδπΔΩφ]/.test(s)) return true;
  // Standalone math function token like "log", "2log", "sin", "cos", "tg"
  if (/^(?:\d+)?(?:log|ln|lg|sin|cos|tg|ctg|tan|cot)$/.test(s)) return true;
  // Expressions with math minus (U+2212) or '+' around numbers/parens (not Polish prose dashes)
  if (/[−+]/.test(s) && !/[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/.test(s) && !/[a-zA-Z]{4,}/.test(s)) {
    return true;
  }
  return false;
}

interface LayoutToken {
  text: string;
  rawStr: string;
  isMath: boolean;
  hasUnicodeMath: boolean;
  /** True if text already contains structured LaTeX (e.g. \frac, \sqrt, ^, _, \begin{cases}) */
  isLatexBuilt: boolean;
  x: number;
  y: number;
  rightX: number;
  /** Original rightX before scripts were appended (allows stacked sub+sup on the same base) */
  origRightX: number;
  bottomY: number;
  baselineY: number;
  fontSize: number;
  fontName: string;
  hasSubscript?: boolean;
  hasSuperscript?: boolean;
  lastScriptKind?: "sup" | "sub";
  lastScriptBaselineY?: number;
  lastScriptFontSize?: number;
  lastScriptRightX?: number;
  rawItems: PositionedTextItem[];
}

interface CandidateBar {
  index: number;
  bbox: BoundingBox;
  used: boolean;
}

/**
 * Convert a math expression fragment into clean KaTeX/MathJax-compatible LaTeX (without outer $...$).
 */
export function toLatexFragment(input: string): string {
  // Replace calligraphic script letters (e.g. 𝒪 -> \mathcal{O}) before standard normalization
  let s = "";
  for (const ch of input) {
    const cp = ch.codePointAt(0)!;
    const cal = MATH_SCRIPT_UPPER[cp];
    if (cal) {
      s += `\\mathcal{${cal}}`;
    } else {
      s += ch;
    }
  }

  // Convert any remaining inline √<radicand> into \sqrt{<radicand>}
  // Handles √32, √2, √x, √(x+1), etc.
  s = s.replace(/√\(([^()]+)\)/g, "\\sqrt{$1}");
  s = s.replace(/√([0-9]+(?:[.,][0-9]+)?|[a-zA-Z](?:[\^_]\{[^}]+\})?)/g, "\\sqrt{$1}");

  // Replace Unicode math operators/symbols with LaTeX commands
  s = s
    .replace(/−/g, "-")
    .replace(/[·⋅]/g, " \\cdot ")
    .replace(/×/g, " \\times ")
    .replace(/÷/g, " \\div ")
    .replace(/≤/g, " \\le ")
    .replace(/≥/g, " \\ge ")
    .replace(/≠/g, " \\ne ")
    .replace(/∈/g, " \\in ")
    .replace(/∉/g, " \\notin ")
    .replace(/±/g, " \\pm ")
    .replace(/∞/g, "\\infty ")
    .replace(/≈/g, " \\approx ")
    .replace(/⇒/g, " \\Rightarrow ")
    .replace(/⇔/g, " \\Leftrightarrow ")
    .replace(/∩/g, " \\cap ")
    .replace(/∪/g, " \\cup ")
    .replace(/∅/g, "\\emptyset ")
    .replace(/⊥/g, " \\perp ")
    .replace(/∥/g, " \\parallel ")
    .replace(/[∡∠]/g, "\\angle ")
    .replace(/△/g, "\\triangle ")
    .replace(/°/g, "^{\\circ}")
    .replace(/π/g, "\\pi ")
    .replace(/α/g, "\\alpha ")
    .replace(/β/g, "\\beta ")
    .replace(/γ/g, "\\gamma ")
    .replace(/δ/g, "\\delta ")
    .replace(/Δ/g, "\\Delta ")
    .replace(/Ω/g, "\\Omega ")
    .replace(/φ/g, "\\varphi ")
    .replace(/ℝ/g, "\\mathbb{R}")
    .replace(/ℤ/g, "\\mathbb{Z}")
    .replace(/ℕ/g, "\\mathbb{N}")
    .replace(/ℚ/g, "\\mathbb{Q}");

  // Convert bare math function names to LaTeX commands (avoid double-escaping already prefixed ones;
  // use letter lookarounds instead of \b because '_' in log_{3} is a JS regex word char!)
  s = s.replace(
    /(?<!\\)(?<![a-zA-Z])(log|ln|sin|cos|tan|cot|arcsin|arccos|lim|max|min|exp|det)(?![a-zA-Z])/g,
    "\\$1",
  );
  s = s.replace(/(?<!\\)(?<![a-zA-Z])(tg|ctg)(?![a-zA-Z])/g, "\\operatorname{$1}");

  // Protect \text{...} blocks so trailing spaces inside \text{dla } are preserved
  const textBlocks: string[] = [];
  s = s.replace(/\\text\{[^{}]*\}/g, (m) => {
    const placeholder = `\u0000TEXT${textBlocks.length}\u0000`;
    textBlocks.push(m);
    return placeholder;
  });

  // Clean up redundant spaces inside LaTeX
  s = s
    .replace(/[ \t]+/g, " ")
    .replace(/\s+([)\],;:.])/g, "$1")
    .replace(/([(\[])\s+/g, "$1")
    .replace(/\{\s+/g, "{")
    .replace(/\s+\}/g, "}")
    .replace(/\s+(\^|_)\{/g, "$1{")
    // Ensure a space after Greek/symbol commands when directly followed by a letter/digit
    .replace(/(\\(?:alpha|beta|gamma|delta|pi|Delta|Omega|varphi|infty|emptyset|angle|triangle))(?=[a-zA-Z0-9])/g, "$1 ")
    // Remove trailing space before ^, _, ), ], }, punctuation
    .replace(/(\\(?:alpha|beta|gamma|delta|pi|Delta|Omega|varphi|infty|emptyset|angle|triangle))\s+(?=[\^_)\]}\.,;:])/g, "$1")
    .trim();

  for (let i = 0; i < textBlocks.length; i++) {
    s = s.replace(`\u0000TEXT${i}\u0000`, textBlocks[i]);
  }

  return s;
}

/**
 * Check whether a token's text ends with a valid scriptable math base
 * (not a Polish prose word, choice label, or task header).
 */
function isValidScriptBase(tok: LayoutToken): boolean {
  const s = tok.text.trim();
  if (!s) return false;
  if (isChoiceLabelText(s) || isTaskHeaderText(s)) return false;
  if (/^Brudnopis$/i.test(s)) return false;
  // Must end with digit, letter, Greek letter, closing delimiter, or brace group
  if (!/[0-9a-zA-Zα-ωΑ-Ω)\]}|]$/.test(s)) return false;

  // Extract trailing alphabetic word (if any) to guard against Polish prose footnotes (e.g. "programowej" + "1")
  const wordMatch = s.match(/([a-zA-ZąćęłńóśźżĄĆĘŁŃÓŚŹŻ]+)$/);
  if (wordMatch && !tok.hasUnicodeMath && !tok.isLatexBuilt) {
    const word = wordMatch[1];
    const lower = word.toLowerCase();
    // Allow known math functions (log, sin, cos, tg, ctg, etc.)
    if (MATH_FUNCTIONS.has(lower)) return true;
    // Allow single-letter variable (e.g., "x", "a", "n", "f", "S")
    if (word.length === 1) return true;
    // Reject Polish prose words of length >= 2 (e.g. "programowej", "od", "na")
    return false;
  }

  return true;
}

function isValidScriptToken(tok: LayoutToken): boolean {
  const s = tok.text.trim();
  if (!s) return false;
  if (s === "√" || s === "{" || s === "}" || s === "|") return false;
  if (isChoiceLabelText(s) || isTaskHeaderText(s)) return false;
  if (/^[.,;:–—…]+$/.test(s)) return false;
  // Must look like a plausible exponent/subscript (short, no long Polish prose words)
  if (s.length > 24) return false;
  if (/[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/.test(s)) return false;
  return true;
}

/**
 * Extract candidate thin horizontal bars (excluding kratka grid micro-segments and table borders).
 */
function extractCandidateBars(page: ExtractedPage): CandidateBar[] {
  const rawHoriz: GraphicPrimitive[] = [];
  const rawVert: GraphicPrimitive[] = [];

  for (const g of page.graphics) {
    if (g.kind !== "vector") continue;
    const { x, y, width, height } = g.bbox;
    if (y < 42 || y > page.height - 50) continue;
    if (x + width < 58 || x > page.width - 58) continue;

    if (height <= 2.4 && width >= 4.0 && width <= 320) {
      rawHoriz.push(g);
    } else if (width <= 2.5 && height >= 10.0) {
      rawVert.push(g);
    }
  }

  // Group 9..19pt horizontal segments by Y to filter out 5mm kratka rows
  const kratkaRowCounts = new Map<number, number>();
  for (const g of rawHoriz) {
    if (g.bbox.width >= 9 && g.bbox.width <= 19) {
      const key = Math.round(g.bbox.y / 2) * 2;
      kratkaRowCounts.set(key, (kratkaRowCounts.get(key) ?? 0) + 1);
    }
  }

  const bars: CandidateBar[] = [];
  let idx = 0;
  for (const g of rawHoriz) {
    const b = g.bbox;
    if (b.width >= 9 && b.width <= 19) {
      const key = Math.round(b.y / 2) * 2;
      if ((kratkaRowCounts.get(key) ?? 0) >= 10) continue;
    }

    // Reject table cell borders / boxes (horizontal line whose left or right end meets a vertical line)
    const touchesVerticalBorder = rawVert.some((v) => {
      const vb = v.bbox;
      const yTouches = vb.y <= b.y + 3.0 && vb.y + vb.height >= b.y - 3.0;
      if (!yTouches) return false;
      const leftTouches = Math.abs(vb.x - b.x) <= 2.5 || Math.abs(vb.x + vb.width - b.x) <= 2.5;
      const rightTouches =
        Math.abs(vb.x - (b.x + b.width)) <= 2.5 ||
        Math.abs(vb.x + vb.width - (b.x + b.width)) <= 2.5;
      return leftTouches || rightTouches;
    });
    if (touchesVerticalBorder) continue;

    bars.push({ index: idx++, bbox: b, used: false });
  }

  return bars;
}

/**
 * Join an ordered list of tokens on a single horizontal math row into a clean LaTeX string.
 */
function joinMathTokensToLatex(tokens: LayoutToken[]): string {
  const sorted = [...tokens].sort((a, b) => a.x - b.x);
  let raw = "";
  let prevRight = -Infinity;
  for (const t of sorted) {
    if (prevRight !== -Infinity) {
      const gap = t.x - prevRight;
      const spaceThreshold = Math.max(1.8, t.fontSize * 0.2);
      if (gap > spaceThreshold && !raw.endsWith(" ") && !t.text.startsWith(" ")) {
        raw += " ";
      }
    }
    raw += t.text;
    prevRight = Math.max(prevRight, t.rightX);
  }
  return toLatexFragment(raw);
}

/**
 * Attach superscript and subscript tokens to their preceding base tokens.
 */
function attachScripts(tokens: LayoutToken[]): LayoutToken[] {
  let list = [...tokens];
  let changed = true;

  while (changed) {
    changed = false;
    // Sort left-to-right, top-to-bottom for deterministic attachment
    list.sort((a, b) => a.x - b.x || a.y - b.y);

    for (let i = 0; i < list.length; i++) {
      const script = list[i];
      if (!isValidScriptToken(script)) continue;

      let bestBaseIdx = -1;
      let bestKind: "sup" | "sub" | "extend" | null = null;
      let bestScore = Infinity;

      for (let j = 0; j < list.length; j++) {
        if (i === j) continue;
        const base = list[j];

        // Case A: Extend an already-attached script (multi-token exponent/subscript like n + 1)
        if (
          base.lastScriptKind &&
          base.lastScriptBaselineY !== undefined &&
          base.lastScriptFontSize !== undefined &&
          base.lastScriptRightX !== undefined
        ) {
          const extGap = script.x - base.lastScriptRightX;
          const sameScriptBaseline = Math.abs(script.baselineY - base.lastScriptBaselineY) <= 1.6;
          const sameScriptSize = Math.abs(script.fontSize - base.lastScriptFontSize) <= 1.0;
          if (extGap >= -1.5 && extGap <= 3.5 && sameScriptBaseline && sameScriptSize) {
            const score = Math.abs(extGap);
            if (score < bestScore) {
              bestScore = score;
              bestBaseIdx = j;
              bestKind = "extend";
            }
            continue;
          }
        }

        if (!isValidScriptBase(base)) continue;
        if (script.fontSize > base.fontSize * 0.88) continue;

        // Horizontal adjacency to base right edge (or original right edge for stacked sub+sup)
        const gapFromRight = script.x - base.rightX;
        const gapFromOrig = script.x - base.origRightX;
        const nearRight = gapFromRight >= -2.5 && gapFromRight <= 4.5;
        const nearOrig =
          (base.hasSubscript || base.hasSuperscript) &&
          gapFromOrig >= -2.5 &&
          gapFromOrig <= 4.5;
        if (!nearRight && !nearOrig) continue;

        const baseMidY = (base.y + base.bottomY) / 2;
        const scriptMidY = (script.y + script.bottomY) / 2;
        const dBaseline = base.baselineY - script.baselineY; // > 0 => script baseline is higher

        // Superscript test (tall delimiters like ')' around a fraction allow a higher exponent)
        const endsWithDelimiter = /[)\]|]$/.test(base.text.trim());
        const maxSupRise = endsWithDelimiter ? base.fontSize * 1.5 : base.fontSize * 1.15;
        const isSup =
          !base.hasSuperscript &&
          dBaseline >= base.fontSize * 0.18 &&
          dBaseline <= maxSupRise &&
          script.bottomY >= base.y - base.fontSize * 0.55 &&
          scriptMidY < baseMidY - base.fontSize * 0.1;

        // Subscript test
        const isSub =
          !base.hasSubscript &&
          dBaseline <= -base.fontSize * 0.08 &&
          dBaseline >= -base.fontSize * 0.75 &&
          script.y >= base.y + base.fontSize * 0.22 &&
          script.y <= base.bottomY + base.fontSize * 0.28 &&
          scriptMidY > baseMidY + base.fontSize * 0.14;

        if (!isSup && !isSub) continue;

        // Only allow stacked nearOrig if attaching the opposite script kind
        if (!nearRight && nearOrig) {
          if (isSup && !base.hasSubscript) continue;
          if (isSub && !base.hasSuperscript) continue;
        }

        const effectiveGap = nearRight ? Math.abs(gapFromRight) : Math.abs(gapFromOrig);
        const score = effectiveGap + Math.abs(dBaseline) * 0.4;
        if (score < bestScore) {
          bestScore = score;
          bestBaseIdx = j;
          bestKind = isSup ? "sup" : "sub";
        }
      }

      if (bestBaseIdx >= 0 && bestKind) {
        const base = list[bestBaseIdx];
        const scriptLatex = toLatexFragment(script.text);

        if (bestKind === "extend" && base.lastScriptKind) {
          // Splice into the trailing ^{...} or _{...}
          const lastBrace = base.text.lastIndexOf("}");
          if (lastBrace >= 0) {
            const gap = script.x - (base.lastScriptRightX ?? base.rightX);
            const sep = gap > 1.8 ? " " : "";
            base.text = `${base.text.slice(0, lastBrace)}${sep}${scriptLatex}}`;
          }
          base.lastScriptRightX = Math.max(base.lastScriptRightX ?? base.rightX, script.rightX);
        } else if (bestKind === "sup") {
          base.text = `${base.text}^{${scriptLatex}}`;
          base.hasSuperscript = true;
          base.lastScriptKind = "sup";
          base.lastScriptBaselineY = script.baselineY;
          base.lastScriptFontSize = script.fontSize;
          base.lastScriptRightX = script.rightX;
        } else {
          base.text = `${base.text}_{${scriptLatex}}`;
          base.hasSubscript = true;
          base.lastScriptKind = "sub";
          base.lastScriptBaselineY = script.baselineY;
          base.lastScriptFontSize = script.fontSize;
          base.lastScriptRightX = script.rightX;
        }

        base.isMath = true;
        base.isLatexBuilt = true;
        base.rightX = Math.max(base.rightX, script.rightX);
        base.rawItems.push(...script.rawItems);

        list.splice(i, 1);
        changed = true;
        break;
      }
    }
  }

  return list;
}

/**
 * Detect square-root vincula (overbars) and collapse separate `√` + radicand tokens into `\sqrt{...}`.
 */
function reconstructRadicals(tokens: LayoutToken[], bars: CandidateBar[]): LayoutToken[] {
  let list = [...tokens];
  // Sort bars left-to-right, top-to-bottom
  const sortedBars = [...bars].sort((a, b) => a.bbox.y - b.bbox.y || a.bbox.x - b.bbox.x);

  // Pass 1: Separate `√` token immediately to the left of a vinculum bar (e.g. √ + 13 under bar)
  // Running this pass before inline √ matching prevents a nearby fraction bar above √ from being mistaken for a vinculum.
  for (const bar of sortedBars) {
    if (bar.used) continue;
    const b = bar.bbox;

    const sqrtIdx = list.findIndex((t) => {
      const s = t.text.trim();
      if (!s.endsWith("√")) return false;
      const rightTouches = t.rightX >= b.x - 2.5 && t.rightX <= b.x + 3.5;
      const yMatches = b.y >= t.y - 4.5 && b.y <= t.y + 4.5;
      return rightTouches && yMatches;
    });

    if (sqrtIdx < 0) continue;

    const sqrtTok = list[sqrtIdx];
    const radicandIndices: number[] = [];
    for (let i = 0; i < list.length; i++) {
      if (i === sqrtIdx) continue;
      const t = list[i];
      if (t.x >= b.x - 2.5 && t.rightX <= b.x + b.width + 3.5) {
        if (t.y >= b.y - 3.5 && t.y <= b.y + 9.5) {
          radicandIndices.push(i);
        }
      }
    }

    if (radicandIndices.length === 0) continue;

    bar.used = true;
    const radTokens = radicandIndices.map((idx) => list[idx]);
    const processedRad = attachScripts(radTokens);
    const radLatex = joinMathTokensToLatex(processedRad);
    const refRad = radTokens.reduce((a, c) => (c.fontSize > a.fontSize ? c : a), radTokens[0]);

    // Check for optional n-th root index (e.g. cube root 3) sitting upper-left of `√`
    const consumedSet = new Set<number>([sqrtIdx, ...radicandIndices]);
    let rootIndexLatex: string | null = null;
    const rootIdxCandidate = list.findIndex((t, idx) => {
      if (consumedSet.has(idx)) return false;
      if (!isValidScriptToken(t)) return false;
      if (t.fontSize > refRad.fontSize * 0.85) return false;
      const xNear = t.rightX >= sqrtTok.x - 2.0 && t.rightX <= sqrtTok.x + 5.5;
      const yAbove = t.baselineY < sqrtTok.baselineY - 1.5 && t.y >= sqrtTok.y - 6.5;
      return xNear && yAbove;
    });
    if (rootIdxCandidate >= 0) {
      consumedSet.add(rootIdxCandidate);
      rootIndexLatex = toLatexFragment(list[rootIdxCandidate].text);
    }

    const prefix = sqrtTok.text.trim().slice(0, -1); // anything before trailing "√"
    const sqrtExpr = rootIndexLatex
      ? `\\sqrt[${rootIndexLatex}]{${radLatex}}`
      : `\\sqrt{${radLatex}}`;

    const allConsumed = [...consumedSet].map((idx) => list[idx]);
    const merged: LayoutToken = {
      text: `${prefix}${sqrtExpr}`,
      rawStr: allConsumed.map((t) => t.rawStr).join(""),
      isMath: true,
      hasUnicodeMath: true,
      isLatexBuilt: true,
      x: Math.min(...allConsumed.map((t) => t.x)),
      rightX: Math.max(b.x + b.width, ...allConsumed.map((t) => t.rightX)),
      origRightX: Math.max(b.x + b.width, ...allConsumed.map((t) => t.rightX)),
      y: Math.min(b.y, refRad.y),
      bottomY: Math.max(...allConsumed.map((t) => t.bottomY)),
      baselineY: refRad.baselineY,
      fontSize: refRad.fontSize,
      fontName: refRad.fontName,
      rawItems: allConsumed.flatMap((t) => t.rawItems),
    };

    list = list.filter((_, idx) => !consumedSet.has(idx));
    list.push(merged);
  }

  // Pass 2: Inline `√` inside a multi-character token (e.g. "(√32 − √2", "= 2√5")
  for (const bar of sortedBars) {
    if (bar.used) continue;
    const b = bar.bbox;

    const inlineIdx = list.findIndex((t) => {
      const s = t.text.trim();
      if (!s.includes("√") || s.endsWith("√")) return false;
      // Vinculum starts after the √ glyph, so b.x is strictly inside/right of t.x + 2.5
      const xOverlaps = b.x >= t.x + 2.5 && b.x <= t.rightX + 2.0;
      const yAtTop = b.y >= t.y - 4.0 && b.y <= t.y + 4.5;
      return xOverlaps && yAtTop;
    });

    if (inlineIdx < 0) continue;

    bar.used = true;
    const inlineTok = list[inlineIdx];

    // If the vinculum extends past inlineTok to cover additional tokens (e.g. √x^2 + 1)
    if (b.x + b.width > inlineTok.rightX + 3.0) {
      const extraIndices: number[] = [];
      for (let i = 0; i < list.length; i++) {
        if (i === inlineIdx) continue;
        const t = list[i];
        if (t.x >= inlineTok.rightX - 1.5 && t.rightX <= b.x + b.width + 3.5) {
          if (t.y >= b.y - 3.5 && t.y <= b.y + 9.5) {
            extraIndices.push(i);
          }
        }
      }
      if (extraIndices.length > 0) {
        const lastRootPos = inlineTok.text.lastIndexOf("√");
        const beforeRoot = inlineTok.text.slice(0, lastRootPos);
        const insideRootHead = inlineTok.text.slice(lastRootPos + 1);
        const extraTokens = attachScripts(extraIndices.map((idx) => list[idx]));
        const radHeadLatex = toLatexFragment(insideRootHead);
        const radTailLatex = joinMathTokensToLatex(extraTokens);
        const fullRad = `${radHeadLatex}${radTailLatex}`.trim();
        const consumedSet = new Set<number>([inlineIdx, ...extraIndices]);
        const allConsumed = [...consumedSet].map((idx) => list[idx]);

        const merged: LayoutToken = {
          ...inlineTok,
          text: `${beforeRoot}\\sqrt{${fullRad}}`,
          isMath: true,
          isLatexBuilt: true,
          rightX: Math.max(b.x + b.width, ...allConsumed.map((t) => t.rightX)),
          origRightX: Math.max(b.x + b.width, ...allConsumed.map((t) => t.rightX)),
          bottomY: Math.max(...allConsumed.map((t) => t.bottomY)),
          rawItems: allConsumed.flatMap((t) => t.rawItems),
        };
        list = list.filter((_, idx) => !consumedSet.has(idx));
        list.push(merged);
      }
    }
  }

  return list;
}

/**
 * Reconstruct fractions (`\frac{num}{den}`) from horizontal fraction bars,
 * processing narrowest bars first so nested fractions work bottom-up.
 */
function reconstructFractions(tokens: LayoutToken[], bars: CandidateBar[]): LayoutToken[] {
  let list = [...tokens];
  const remainingBars = bars
    .filter((b) => !b.used)
    .sort((a, b) => a.bbox.width - b.bbox.width);

  for (const bar of remainingBars) {
    const b = bar.bbox;
    const barLeft = b.x;
    const barRight = b.x + b.width;

    // Collect candidate numerator tokens strictly within the bar's horizontal span and just above it
    const numCandidates: number[] = [];
    const denCandidates: number[] = [];

    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      if (isChoiceLabelText(t.text) || isTaskHeaderText(t.text) || /^Brudnopis$/i.test(t.text)) {
        continue;
      }
      // Horizontal containment check: token must sit within the fraction bar (small 5.5pt slack)
      if (t.x < barLeft - 5.5 || t.rightX > barRight + 5.5) continue;

      const midY = (t.y + t.bottomY) / 2;
      if (midY < b.y - 1.0 && t.bottomY <= b.y + 3.5 && t.bottomY >= b.y - 16.0) {
        numCandidates.push(i);
      } else if (midY > b.y + 1.0 && t.y >= b.y - 3.5 && t.y <= b.y + 16.0) {
        denCandidates.push(i);
      }
    }

    if (numCandidates.length === 0 || denCandidates.length === 0) continue;

    // Pick only the row immediately above the bar for numerator (avoid pulling an unrelated line above)
    const maxNumBottomY = Math.max(...numCandidates.map((i) => list[i].bottomY));
    if (b.y - maxNumBottomY > 8.0) continue;
    const numIndices = numCandidates.filter((i) => maxNumBottomY - list[i].bottomY <= 7.0);

    // Pick only the row immediately below the bar for denominator
    const minDenTopY = Math.min(...denCandidates.map((i) => list[i].y));
    if (minDenTopY - b.y > 8.0) continue;
    const denIndices = denCandidates.filter((i) => list[i].y - minDenTopY <= 7.0);

    if (numIndices.length === 0 || denIndices.length === 0) continue;

    bar.used = true;
    const numTokens = numIndices.map((i) => list[i]);
    const denTokens = denIndices.map((i) => list[i]);
    const numLatex = joinMathTokensToLatex(numTokens);
    const denLatex = joinMathTokensToLatex(denTokens);

    if (!numLatex || !denLatex) continue;

    const consumedSet = new Set<number>([...numIndices, ...denIndices]);
    const allConsumed = [...numTokens, ...denTokens];
    const refFs = Math.max(...allConsumed.map((t) => t.fontSize), 11.0);

    // Anchor vertical position to the fraction bar (the math axis = vertical center of the surrounding line!)
    const merged: LayoutToken = {
      text: `\\frac{${numLatex}}{${denLatex}}`,
      rawStr: `${numLatex}/${denLatex}`,
      isMath: true,
      hasUnicodeMath: true,
      isLatexBuilt: true,
      x: Math.min(barLeft, ...allConsumed.map((t) => t.x)),
      rightX: Math.max(barRight, ...allConsumed.map((t) => t.rightX)),
      origRightX: Math.max(barRight, ...allConsumed.map((t) => t.rightX)),
      y: b.y - refFs * 0.5,
      bottomY: b.y + refFs * 0.5,
      baselineY: b.y + refFs * 0.35,
      fontSize: refFs,
      fontName: allConsumed[0].fontName,
      rawItems: allConsumed.flatMap((t) => t.rawItems),
    };

    list = list.filter((_, idx) => !consumedSet.has(idx));
    list.push(merged);
  }

  return list;
}

/**
 * Reconstruct piecewise / system-of-equations brace blocks into `\begin{cases} ... \end{cases}`.
 */
function reconstructCasesBlocks(tokens: LayoutToken[]): LayoutToken[] {
  let list = [...tokens];
  let changed = true;

  while (changed) {
    changed = false;
    for (let i = 0; i < list.length; i++) {
      const brace = list[i];
      const trimmed = brace.text.trim();
      // Must end with `{` and not contain a matching `}`
      if (!trimmed.endsWith("{") || trimmed.includes("}")) continue;

      // Gather tokens to the right of the brace within vertical window
      const rightCandidates: Array<{ idx: number; tok: LayoutToken }> = [];
      for (let j = 0; j < list.length; j++) {
        if (i === j) continue;
        const t = list[j];
        if (isTaskHeaderText(t.text) || isChoiceLabelText(t.text) || /^Brudnopis$/i.test(t.text)) {
          continue;
        }
        if (t.x >= brace.rightX - 2.0 && t.y >= brace.y - 48 && t.y <= brace.bottomY + 48) {
          rightCandidates.push({ idx: j, tok: t });
        }
      }
      if (rightCandidates.length < 2) continue;

      // Group right candidates into rows by Y
      rightCandidates.sort((a, b) => a.tok.y - b.tok.y || a.tok.x - b.tok.x);
      const rows: Array<Array<{ idx: number; tok: LayoutToken }>> = [];
      for (const entry of rightCandidates) {
        const lastRow = rows[rows.length - 1];
        if (!lastRow || Math.abs(entry.tok.y - lastRow[0].tok.y) > 5.5) {
          rows.push([entry]);
        } else {
          lastRow.push(entry);
        }
      }

      // Filter rows that actually start near the brace (within 22pt horizontally)
      const braceRows: Array<Array<{ idx: number; tok: LayoutToken }>> = [];
      for (const row of rows) {
        row.sort((a, b) => a.tok.x - b.tok.x);
        if (row[0].tok.x <= brace.rightX + 22) {
          // Keep tokens in this row until any huge horizontal gap (> 75pt)
          const kept: Array<{ idx: number; tok: LayoutToken }> = [row[0]];
          for (let k = 1; k < row.length; k++) {
            const gap = row[k].tok.x - kept[kept.length - 1].tok.rightX;
            if (gap > 75) break;
            kept.push(row[k]);
          }
          braceRows.push(kept);
        }
      }

      if (braceRows.length < 2) continue;

      // Keep contiguous cluster of rows vertically bracketing the brace
      const validRows = braceRows.filter((r) => {
        const ry = r[0].tok.y;
        return ry >= brace.y - 36 && ry <= brace.bottomY + 36;
      });
      if (validRows.length < 2) continue;

      const topY = validRows[0][0].tok.y;
      const bottomY = validRows[validRows.length - 1][0].tok.y;
      if (bottomY - topY < 10) continue;
      if (topY > brace.y + 5 || bottomY < brace.y - 5) continue;

      // Ensure consecutive row spacing is reasonable (<= 28pt)
      let spacingOk = true;
      for (let r = 1; r < validRows.length; r++) {
        if (validRows[r][0].tok.y - validRows[r - 1][0].tok.y > 28) {
          spacingOk = false;
          break;
        }
      }
      if (!spacingOk) continue;

      // Format each row (handle "dla <condition>" cleanly with & \text{dla })
      const formattedRows = validRows.map((row) => {
        const dlaPos = row.findIndex((e) => /^dla$/i.test(e.tok.text.trim()));
        if (dlaPos > 0 && dlaPos < row.length - 1) {
          const leftLatex = joinMathTokensToLatex(row.slice(0, dlaPos).map((e) => e.tok));
          const rightLatex = joinMathTokensToLatex(row.slice(dlaPos + 1).map((e) => e.tok));
          return `${leftLatex} & \\text{dla } ${rightLatex}`;
        }
        return joinMathTokensToLatex(row.map((e) => e.tok));
      });

      const prefixRaw = trimmed.slice(0, -1).trim();
      const prefixLatex = prefixRaw ? `${toLatexFragment(prefixRaw)} ` : "";
      const casesLatex = `${prefixLatex}\\begin{cases} ${formattedRows.join(" \\\\ ")} \\end{cases}`;

      const consumedIndices = new Set<number>([
        i,
        ...validRows.flatMap((r) => r.map((e) => e.idx)),
      ]);
      const allConsumed = [...consumedIndices].map((idx) => list[idx]);

      const merged: LayoutToken = {
        text: casesLatex,
        rawStr: casesLatex,
        isMath: true,
        hasUnicodeMath: true,
        isLatexBuilt: true,
        x: brace.x,
        rightX: Math.max(...allConsumed.map((t) => t.rightX)),
        origRightX: Math.max(...allConsumed.map((t) => t.rightX)),
        y: brace.y,
        bottomY: brace.bottomY,
        baselineY: brace.baselineY,
        fontSize: brace.fontSize,
        fontName: brace.fontName,
        rawItems: allConsumed.flatMap((t) => t.rawItems),
      };

      list = list.filter((_, idx) => !consumedIndices.has(idx));
      list.push(merged);
      changed = true;
      break;
    }
  }

  return list;
}

/**
 * Render a sorted single horizontal row of LayoutTokens into clean text with inline LaTeX `$...$`.
 */
function renderLineTokensToText(lineTokens: LayoutToken[]): string {
  const tokens = [...lineTokens].sort((a, b) => a.x - b.x);
  if (tokens.length === 0) return "";

  // Determine math membership per token, absorbing closely adjacent numbers/delimiters into math runs
  const isMathFlags = tokens.map((t) => t.isMath);

  // Helper: count unmatched opening '(' / '[' in the contiguous math run ending at idx
  const hasUnmatchedOpenDelim = (endIdx: number): boolean => {
    let parenDepth = 0;
    let bracketDepth = 0;
    let start = endIdx;
    while (start > 0 && isMathFlags[start - 1]) start--;
    for (let k = start; k <= endIdx; k++) {
      for (const ch of tokens[k].text) {
        if (ch === "(") parenDepth++;
        else if (ch === ")") parenDepth--;
        else if (ch === "[") bracketDepth++;
        else if (ch === "]") bracketDepth--;
      }
    }
    return parenDepth > 0 || bracketDepth > 0;
  };

  // Forward pass: a plain number or matching closing delimiter / interval separator joins a math run
  for (let i = 1; i < tokens.length; i++) {
    if (isMathFlags[i]) continue;
    if (!isMathFlags[i - 1]) continue;
    const prev = tokens[i - 1];
    const cur = tokens[i];
    const gap = cur.x - prev.rightX;
    const s = cur.text.trim();
    if (gap <= Math.max(8.0, cur.fontSize * 0.75)) {
      if (isPlainNumberText(s)) {
        if (!/[.,;:]$/.test(prev.text.trim())) {
          isMathFlags[i] = true;
        }
      } else if (/^[)\]]+$/.test(s) && hasUnmatchedOpenDelim(i - 1)) {
        isMathFlags[i] = true;
      } else if (
        /^[;,]$/.test(s) &&
        i + 1 < tokens.length &&
        isMathFlags[i + 1] &&
        hasUnmatchedOpenDelim(i - 1)
      ) {
        isMathFlags[i] = true;
      }
    }
  }

  // Backward pass: a plain opening delimiter or number immediately preceding a math token (small gap) joins it
  // e.g. "(" + "\frac{1}{2}" or "2" + "\sqrt{5}"
  for (let i = tokens.length - 2; i >= 0; i--) {
    if (isMathFlags[i]) continue;
    if (!isMathFlags[i + 1]) continue;
    const cur = tokens[i];
    const next = tokens[i + 1];
    const gap = next.x - cur.rightX;
    const s = cur.text.trim();
    if (gap <= Math.max(6.0, cur.fontSize * 0.6)) {
      if (/^[(\[|]+$/.test(s) || (isPlainNumberText(s) && next.isLatexBuilt)) {
        isMathFlags[i] = true;
      }
    }
  }

  // Second forward check in case backward pass opened a '(' before a fraction that needs its matching ')' or ','
  for (let i = 1; i < tokens.length; i++) {
    if (isMathFlags[i] || !isMathFlags[i - 1]) continue;
    const prev = tokens[i - 1];
    const cur = tokens[i];
    const gap = cur.x - prev.rightX;
    const s = cur.text.trim();
    if (gap <= Math.max(8.0, cur.fontSize * 0.75)) {
      if (/^[)\]]+$/.test(s) && hasUnmatchedOpenDelim(i - 1)) {
        isMathFlags[i] = true;
      } else if (
        /^[;,]$/.test(s) &&
        i + 1 < tokens.length &&
        isMathFlags[i + 1] &&
        hasUnmatchedOpenDelim(i - 1)
      ) {
        isMathFlags[i] = true;
      }
    }
  }

  // Build output by merging consecutive math tokens (with small horizontal gaps) into single `$...$` spans
  let out = "";
  let i = 0;
  let lastRightX = -Infinity;

  while (i < tokens.length) {
    const tok = tokens[i];

    // Insert inter-token space before this segment if needed
    if (lastRightX !== -Infinity) {
      const gap = tok.x - lastRightX;
      const spaceThreshold = Math.max(1.8, tok.fontSize * 0.2);
      const startsWithTightPunct = /^[.,;:!?)\]]/.test(tok.text);
      if (
        gap > spaceThreshold &&
        !startsWithTightPunct &&
        !out.endsWith(" ") &&
        !tok.text.startsWith(" ")
      ) {
        out += " ";
      }
    }

    if (!isMathFlags[i]) {
      out += tok.text;
      lastRightX = Math.max(lastRightX, tok.rightX);
      i++;
      continue;
    }

    // Collect contiguous math run (split if there is a wide column gap > 16pt)
    const run: LayoutToken[] = [tok];
    let runRightX = tok.rightX;
    let j = i + 1;
    while (j < tokens.length && isMathFlags[j]) {
      const gap = tokens[j].x - runRightX;
      if (gap > Math.max(16, tok.fontSize * 1.5)) break;
      run.push(tokens[j]);
      runRightX = Math.max(runRightX, tokens[j].rightX);
      j++;
    }

    const latex = joinMathTokensToLatex(run);
    // Avoid wrapping trivial plain integers/punctuation that don't benefit from $...$
    if (isPlainNumberText(latex) || /^[.,;:!?]+$/.test(latex)) {
      out += latex;
    } else {
      out += `$${latex}$`;
    }

    lastRightX = Math.max(lastRightX, runRightX);
    i = j;
  }

  return out.replace(/[ \t]+/g, " ").trim();
}

export interface ReconstructMathLinesOptions {
  /** Strip left/right CKE examiner scoring strips (x < 62 or x > pageWidth - 65) */
  stripExaminerMargins?: boolean;
}

/**
 * Reconstruct geometrically laid-out mathematics (fractions, exponents, subscripts,
 * square roots, piecewise cases) from a PDF page into clean TextLine[] with inline LaTeX `$...$`.
 */
export function reconstructMathLines(
  page: ExtractedPage,
  options: ReconstructMathLinesOptions = {},
): TextLine[] {
  const stripMargins = options.stripExaminerMargins ?? false;

  const filteredItems = page.textItems.filter((it) => {
    if (!it.str || it.str.trim().length === 0) return false;
    if (stripMargins && page.width > 500) {
      const right = it.x + Math.max(it.width, it.fontSize * 0.4);
      if (right < 62) return false;
      if (it.x > page.width - 65) return false;
    }
    return true;
  });

  if (filteredItems.length === 0) return [];

  // Initialize LayoutTokens
  let tokens: LayoutToken[] = filteredItems
    .map((it): LayoutToken | null => {
      const norm = normalizeMathText(it.str);
      if (!norm) return null;
      const rightX = it.x + Math.max(it.width, it.fontSize * 0.25);
      const hasUni = hasUnicodeMathSymbol(it.str);
      const isMath = looksLikeMathExpression(norm, it.str);
      return {
        text: norm,
        rawStr: it.str,
        isMath,
        hasUnicodeMath: hasUni,
        isLatexBuilt: false,
        x: it.x,
        y: it.y,
        rightX,
        origRightX: rightX,
        bottomY: it.y + it.height,
        baselineY: it.baselineY,
        fontSize: it.fontSize,
        fontName: it.fontName,
        rawItems: [it],
      };
    })
    .filter((t): t is LayoutToken => t !== null);

  // Extract thin horizontal bars (fraction bars + radical vincula)
  const bars = extractCandidateBars(page);

  // Phase 1: Reconstruct radicals (`\sqrt{...}`) and consume vinculum bars
  tokens = reconstructRadicals(tokens, bars);

  // Phase 2: Attach superscripts and subscripts (Pass 1 — inside numerators/denominators and regular lines)
  tokens = attachScripts(tokens);

  // Phase 3: Reconstruct fractions (`\frac{...}{...}`) bottom-up
  tokens = reconstructFractions(tokens, bars);

  // Phase 4: Attach superscripts and subscripts (Pass 2 — exponents on/with fractions)
  tokens = attachScripts(tokens);

  // Phase 5: Reconstruct piecewise / system-of-equations braces (`\begin{cases}...\end{cases}`)
  tokens = reconstructCasesBlocks(tokens);

  // Phase 6: Group tokens into horizontal lines
  tokens.sort((a, b) => {
    const dy = a.y - b.y;
    if (Math.abs(dy) > 3.5) return dy;
    return a.x - b.x;
  });

  const rawLines: LayoutToken[][] = [];
  for (const tok of tokens) {
    const lastLine = rawLines[rawLines.length - 1];
    if (!lastLine) {
      rawLines.push([tok]);
      continue;
    }
    const lineRef = lastLine[0];
    const tolerance = Math.max(4.5, Math.min(lineRef.fontSize, tok.fontSize) * 0.52);
    if (Math.abs(tok.y - lineRef.y) <= tolerance) {
      lastLine.push(tok);
    } else {
      rawLines.push([tok]);
    }
  }

  return rawLines
    .map((lineTokens): TextLine => {
      lineTokens.sort((a, b) => a.x - b.x);
      const text = renderLineTokensToText(lineTokens);
      const allItems = lineTokens.flatMap((t) => t.rawItems);
      return {
        page: page.pageNumber,
        y: Math.min(...lineTokens.map((t) => t.y)),
        bottomY: Math.max(...lineTokens.map((t) => t.bottomY)),
        x: Math.min(...lineTokens.map((t) => t.x)),
        rightX: Math.max(...lineTokens.map((t) => t.rightX)),
        text,
        items: allItems,
      };
    })
    .filter((line) => line.text.length > 0)
    .sort((a, b) => a.y - b.y);
}
