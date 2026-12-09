// Learning mode: the schema for courses. A course is plain data (one module per course in
// ./courses/), so new courses can be added without touching the Learn UI.
//
// Lesson text is written for 12–16-year-olds: short sentences, plain words, one idea at a time.
// Inline code in teach paragraphs is written between backticks: "Use `print()` to show text."

/** Languages a course can teach. Each one knows how to run (see ../learning/runner.ts). */
export type LessonLang = "python" | "java" | "javascript" | "cpp" | "html";

export interface Course {
  /** Stable id, used for saved progress ("python", "java", ...). Never rename once shipped. */
  id: string;
  /** Shown on the course card, e.g. "Python". */
  title: string;
  language: LessonLang;
  /** Monaco language id for the editors ("python", "java", "javascript", "cpp", "html"). */
  monacoLanguage: string;
  /** File name the lesson code is saved as and run from, e.g. "main.py", "Main.java". */
  fileName: string;
  /** Per-language accent colour (matches src/editions.ts). */
  accent: string;
  /** Codicon name for the card. */
  icon: string;
  /** One or two sentences on the course card. */
  blurb: string;
  /** "full" courses go from a first program to loops, functions and lists; "starter" ones are short. */
  level: "full" | "starter";
  /** Tools the student needs installed, shown on the card (e.g. "Python 3", "JDK 17+"). */
  needs?: string;
  lessons: Lesson[];
}

export interface Lesson {
  /** Stable id inside the course, used for saved progress. Never rename once shipped. */
  id: string;
  title: string;
  /** One sentence, shown at the top: "Print your name and age on two lines." (no "Objective:" prefix). */
  objective: string;
  /** Teach step: short paragraphs in plain words. Inline code goes between backticks. */
  teach: string[];
  /** The small example. Shown in Teach, typed over in Type along, run in Try it. Use spaces, not tabs. */
  example: string;
  /** What the example prints when run (shown in Try it as "You should see"). */
  exampleOutput?: string;
  /** Try it: a nudge to change something and run again, e.g. "Change the name and run it again." */
  tryIt?: string;
  challenge: Challenge;
}

export interface Challenge {
  /** What to do, in one to three sentences. */
  task: string;
  /** Code the challenge editor starts with (may be empty, or a skeleton like a Java class). */
  starter: string;
  /** How the program's output is checked. */
  expect: OutputCheck;
  /** Extra checks on the code itself, e.g. "uses a for loop". All must pass. */
  codeChecks?: CodeCheck[];
  /** [small hint, bigger hint]. The small one shows after the first failed check, the bigger one is offered after 2. */
  hints: [string, string];
  /** A correct answer, offered after 3 failed checks. Must pass `expect` and `codeChecks`. */
  solution: string;
}

/**
 * Output checks ignore whitespace differences: each line is trimmed, runs of spaces become one
 * space, and empty lines are dropped before comparing.
 *  - exact: the normalized output must equal the normalized text.
 *  - regex: the pattern must match somewhere in the normalized output (lines joined with "\n").
 *  - dom (HTML/CSS courses): the page is rendered and every selector must match an element;
 *    `text` (a regex) must match its text, and `style` checks computed CSS values (regex).
 */
export type OutputCheck =
  | { kind: "exact"; text: string }
  | { kind: "regex"; pattern: string; flags?: string; /** what a correct run prints, for the hint "Expected something like" */ sample: string }
  | { kind: "dom"; checks: DomCheck[] };

export interface DomCheck {
  selector: string;
  /** Regex the element's text must match. */
  text?: string;
  /** Computed style property (CSS name, e.g. "color") and a regex its value must match (e.g. "rgb\\(255, 0, 0\\)"). */
  style?: { prop: string; value: string };
  /** Friendly message when this check fails. */
  message: string;
}

export interface CodeCheck {
  /** Regex tested against the code (comments are not removed). */
  pattern: string;
  flags?: string;
  /** true (default): the code must match. false: the code must NOT match. */
  must?: boolean;
  /** Friendly message when the check fails, e.g. "Use a for loop to repeat the line." */
  message: string;
}
