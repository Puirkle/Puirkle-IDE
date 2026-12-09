// Starter content for new files, by language: so a new file starts as a working program
// (C/C++ includes and main, an HTML5 page, a Python main guard…) instead of an empty page.
// Java isn't here: .java files go through the New Java Class wizard.

/** Where the cursor lands. Not "$0": that means something in shell and Perl. */
const CUR = "\u0001";

export interface FileTemplate {
  text: string;
  /** 1-based cursor position after the file opens. */
  line: number;
  col: number;
}

const ident = (s: string) => s.replace(/[^A-Za-z0-9_]/g, "_").replace(/^(\d)/, "_$1");
const pascal = (s: string) =>
  s.replace(/(^|[-_.\s]+)([a-zA-Z0-9])/g, (_m, _sep, c: string) => c.toUpperCase()).replace(/[^A-Za-z0-9]/g, "").replace(/^(\d)/, "_$1") || "Main";
const camel = (s: string) => {
  const p = pascal(s);
  return p.charAt(0).toLowerCase() + p.slice(1);
};
const title = (s: string) => s.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

/** Package/namespace from the folders under a source root (src/main/kotlin/com/x -> com.x). */
function packageFrom(dirParts: string[]): string {
  const markers = ["kotlin", "java", "scala", "src"];
  let start = -1;
  dirParts.forEach((p, i) => {
    if (markers.includes(p.toLowerCase())) start = i;
  });
  return dirParts.slice(start + 1).filter((p) => /^[A-Za-z_]\w*$/.test(p)).join(".");
}

// Library starters (w3schools tutorials): picked by a file name that mentions the library, like
// jquery-demo.html, bootstrap.html, numpy_test.py or pandas_intro.py.

const htmlJquery = (t: string) => `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${t}</title>
  <script src="https://code.jquery.com/jquery-3.7.1.min.js"></script>
</head>
<body>
  <h1>jQuery</h1>
  <p id="message">Click the button to hide this text.</p>
  <button id="toggle">Hide / show</button>

  <script>
    $(document).ready(function () {
      $("#toggle").click(function () {
        $("#message").toggle();
      });
      ${CUR}
    });
  </script>
</body>
</html>
`;

const htmlBootstrap = (t: string) => `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${t}</title>
  <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" rel="stylesheet">
</head>
<body>
  <div class="container mt-4">
    <h1 class="text-primary">Bootstrap</h1>
    <div class="alert alert-success">This page uses Bootstrap's ready-made styles.</div>
    <button type="button" class="btn btn-primary" data-bs-toggle="collapse" data-bs-target="#more">Show more</button>
    <div class="collapse mt-3" id="more">
      <div class="card card-body">Hello from a Bootstrap card!</div>
    </div>
    ${CUR}
  </div>
  <script src="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js"></script>
</body>
</html>
`;

/** Needs: pip install django. A whole Django page render in one file, no project needed. */
const PY_DJANGO = `# Needs Django: pip install django
import django
from django.conf import settings

settings.configure(TEMPLATES=[{"BACKEND": "django.template.backends.django.DjangoTemplates"}])
django.setup()

from django.template import Context, Template

page = Template("Hello {{ name }}! You have {{ items|length }} items: {{ items|join:', ' }}.")
print(page.render(Context({"name": "Django", "items": ["apple", "banana", "cherry"]})))
${CUR}
`;

const PY_NUMPY = `# Needs NumPy: pip install numpy
import numpy as np

arr = np.array([1, 2, 3, 4, 5])
print(arr)
print("Doubled:", arr * 2)
print("Mean:", arr.mean())

grid = np.arange(12).reshape(3, 4)
print(grid)
${CUR}
`;

const PY_PANDAS = `# Needs pandas: pip install pandas
import pandas as pd

data = {
    "name": ["Ana", "Ben", "Cleo"],
    "age": [14, 15, 13],
}
df = pd.DataFrame(data)
print(df)
print("Average age:", df["age"].mean())
print(df[df["age"] > 13])
${CUR}
`;

const PY_SCIPY = `# Needs SciPy: pip install scipy
from scipy import constants, optimize

print("Liters in a cubic meter:", constants.liter ** -1)

# Find the x where x**2 - 2 is zero (the square root of 2).
result = optimize.root_scalar(lambda x: x**2 - 2, bracket=[0, 2])
print("Square root of 2:", result.root)
${CUR}
`;

/** A mongosh script: run (F5) with mongosh --file; needs a MongoDB server on this computer. */
const mongoScript = (dbName: string) => `// MongoDB script: Run (F5) runs it with mongosh. It needs a MongoDB server running on this computer.
const school = db.getSiblingDB("${dbName}");

school.students.drop();
school.students.insertMany([
  { name: "Ana", age: 14 },
  { name: "Ben", age: 15 },
  { name: "Cleo", age: 13 },
]);

printjson(school.students.find({ age: { $gt: 13 } }).toArray());
${CUR}
`;

function body(name: string, stem: string, ext: string, dirParts: string[], rootName: string): string | null {
  const lower = name.toLowerCase();
  const folder = dirParts[dirParts.length - 1] ?? rootName;
  // Files known by full name.
  if (lower === "makefile") return `.PHONY: all clean\n\nall:\n\t${CUR}\n\nclean:\n\t\n`;
  if (lower === "dockerfile") return `FROM ubuntu:24.04\n\nWORKDIR /app\nCOPY . .\n\n${CUR}\n`;
  if (lower === "cmakelists.txt") {
    const p = ident(rootName) || "app";
    return `cmake_minimum_required(VERSION 3.20)\nproject(${p} LANGUAGES CXX)\n\nset(CMAKE_CXX_STANDARD 20)\nset(CMAKE_CXX_STANDARD_REQUIRED ON)\n\nadd_executable(${p} main.cpp)\n${CUR}`;
  }
  switch (ext) {
    case "c":
      return `#include <stdio.h>\n\nint main(void) {\n    ${CUR}\n    return 0;\n}\n`;
    case "cpp":
    case "cc":
    case "cxx":
      return `#include <iostream>\n\nint main() {\n    ${CUR}\n    return 0;\n}\n`;
    case "h":
    case "hpp":
    case "hh":
    case "hxx": {
      const guard = `${ident(stem).toUpperCase()}_${ext.toUpperCase()}`;
      return `#ifndef ${guard}\n#define ${guard}\n\n${CUR}\n\n#endif // ${guard}\n`;
    }
    case "cs": {
      const ns = [ident(rootName), ...dirParts.map(ident)].filter(Boolean).join(".") || "App";
      if (stem === "Program")
        return `namespace ${ns};\n\npublic static class Program\n{\n    public static void Main(string[] args)\n    {\n        ${CUR}\n    }\n}\n`;
      return `namespace ${ns};\n\npublic class ${pascal(stem)}\n{\n    ${CUR}\n}\n`;
    }
    case "py":
    case "pyw":
      if (stem === "__init__") return null;
      if (/django/i.test(stem)) return PY_DJANGO;
      if (/numpy/i.test(stem)) return PY_NUMPY;
      if (/pandas/i.test(stem)) return PY_PANDAS;
      if (/scipy/i.test(stem)) return PY_SCIPY;
      if (/^test_|_test$/.test(stem)) return `def test_${ident(stem.replace(/^test_|_test$/g, ""))}():\n    ${CUR}\n`;
      return `def main():\n    ${CUR}\n\n\nif __name__ == "__main__":\n    main()\n`;
    case "html":
    case "htm":
      if (/jquery/i.test(stem)) return htmlJquery(title(stem));
      if (/bootstrap/i.test(stem)) return htmlBootstrap(title(stem));
      return `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n  <title>${title(stem)}</title>\n</head>\n<body>\n  ${CUR}\n</body>\n</html>\n`;
    case "scss":
      return `// Run (F5) compiles this file to ${stem}.css next to it.\n$main-color: #2a7ae2;\n$link-color: #1b5fb8;\n$gap: 16px;\n\nbody {\n  font-family: system-ui, sans-serif;\n  margin: $gap;\n\n  h1 {\n    color: $main-color;\n  }\n\n  a {\n    color: $link-color;\n    &:hover {\n      text-decoration: underline;\n    }\n  }\n}\n${CUR}`;
    case "sass":
      return `// Run (F5) compiles this file to ${stem}.css next to it.\n$main-color: #2a7ae2\n$gap: 16px\n\nbody\n  font-family: system-ui, sans-serif\n  margin: $gap\n\n  h1\n    color: $main-color\n${CUR}`;
    case "css":
    case "less":
      return `*,\n*::before,\n*::after {\n  box-sizing: border-box;\n}\n\nbody {\n  margin: 0;\n  font-family: system-ui, sans-serif;\n  ${CUR}\n}\n`;
    case "js":
    case "cjs":
    case "mongodb":
      if (ext === "mongodb" || /mongo/i.test(stem)) return mongoScript(ident(stem.replace(/\.mongodb$/i, "")).toLowerCase() || "school");
      return `"use strict";\n\n${CUR}\n`;
    case "mjs":
    case "ts":
    case "mts":
      if (/\.(test|spec)$/.test(stem)) return `import { describe, it, expect } from "vitest";\n\ndescribe("${stem.replace(/\.(test|spec)$/, "")}", () => {\n  it("works", () => {\n    ${CUR}\n  });\n});\n`;
      return `export function ${camel(stem)}() {\n  ${CUR}\n}\n`;
    case "jsx":
    case "tsx":
      return `export default function ${pascal(stem)}() {\n  return (\n    <div>${CUR}</div>\n  );\n}\n`;
    case "vue":
      return `<script setup>\n${CUR}\n</script>\n\n<template>\n  <div></div>\n</template>\n\n<style scoped>\n</style>\n`;
    case "svelte":
      return `<script>\n  ${CUR}\n</script>\n\n<main></main>\n\n<style>\n</style>\n`;
    case "php":
      return `<?php\n\ndeclare(strict_types=1);\n\n${CUR}\n`;
    case "rs":
      if (stem === "main" || folder === "bin") return `fn main() {\n    ${CUR}\n}\n`;
      if (stem === "lib" || stem === "mod") return `${CUR}\n`;
      return `${CUR}\n\n#[cfg(test)]\nmod tests {\n    use super::*;\n}\n`;
    case "go": {
      const pkg = stem === "main" || !dirParts.length || folder === rootName ? "main" : ident(folder).toLowerCase();
      if (stem.endsWith("_test")) return `package ${pkg}\n\nimport "testing"\n\nfunc Test${pascal(stem.replace(/_test$/, ""))}(t *testing.T) {\n\t${CUR}\n}\n`;
      if (pkg === "main") return `package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Println("Hello")${CUR}\n}\n`;
      return `package ${pkg}\n\n${CUR}\n`;
    }
    case "kt": {
      const pkg = packageFrom(dirParts);
      const head = pkg ? `package ${pkg}\n\n` : "";
      if (/^main$/i.test(stem)) return `${head}fun main() {\n    ${CUR}\n}\n`;
      return `${head}class ${pascal(stem)} {\n    ${CUR}\n}\n`;
    }
    case "scala": {
      const pkg = packageFrom(dirParts);
      const head = pkg ? `package ${pkg}\n\n` : "";
      if (/^main$/i.test(stem)) return `${head}object Main {\n  def main(args: Array[String]): Unit = {\n    ${CUR}\n  }\n}\n`;
      return `${head}class ${pascal(stem)} {\n  ${CUR}\n}\n`;
    }
    case "swift":
      return `let name = "Swift"\nlet scores = [7, 9, 4]\n\nprint("Hello, \\(name)!")\nprint("Total score: \\(scores.reduce(0, +))")\n${CUR}\n`;
    case "r":
      return `# Run (F5) runs this file with Rscript.\nages <- c(14, 15, 13, 16)\nnames <- c("Ana", "Ben", "Cleo", "Dev")\n\nstudents <- data.frame(name = names, age = ages)\nprint(students)\ncat("Average age:", mean(ages), "\\n")\n${CUR}\n`;
    case "dart":
      return `void main() {\n  ${CUR}\n}\n`;
    case "rb":
      return `# frozen_string_literal: true\n\n${CUR}\n`;
    case "pl":
      return `#!/usr/bin/env perl\nuse strict;\nuse warnings;\n\n${CUR}\n`;
    case "lua":
      if (stem === "main" || stem === "init") return `${CUR}\n`;
      return `local M = {}\n\n${CUR}\n\nreturn M\n`;
    case "sh":
    case "bash":
      return `#!/usr/bin/env bash\nset -euo pipefail\n\n${CUR}\n`;
    case "ps1":
      return `Set-StrictMode -Version Latest\n$ErrorActionPreference = 'Stop'\n\n${CUR}\n`;
    case "bat":
    case "cmd":
      return `@echo off\nsetlocal\n\n${CUR}\n`;
    case "sql":
      return (
        `-- Run (F5) runs this file with SQLite. The tables are kept in ${stem}.db next to it.\n` +
        `DROP TABLE IF EXISTS Customers;\n\n` +
        `CREATE TABLE Customers (\n  CustomerID INTEGER PRIMARY KEY,\n  CustomerName TEXT NOT NULL,\n  City TEXT,\n  Country TEXT\n);\n\n` +
        `INSERT INTO Customers (CustomerName, City, Country) VALUES\n  ('Alfreds Futterkiste', 'Berlin', 'Germany'),\n  ('Around the Horn', 'London', 'UK'),\n  ('Berglunds snabbköp', 'Luleå', 'Sweden');\n\n` +
        `SELECT * FROM Customers WHERE Country = 'Germany';\n${CUR}\n`
      );
    case "xml":
      return `<?xml version="1.0" encoding="UTF-8"?>\n<note>\n  <to>Tove</to>\n  <from>Jani</from>\n  <heading>Reminder</heading>\n  <body>Don't forget me this weekend!</body>\n</note>\n${CUR}`;
    case "svg":
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">\n  ${CUR}\n</svg>\n`;
    case "md":
    case "markdown":
      return `# ${title(stem)}\n\n${CUR}\n`;
    default:
      return null;
  }
}

/**
 * Starter content for a new file, or null to leave it empty.
 * `relDir` is the folder relative to the project root, `rootName` the project folder's name.
 */
export function templateFor(fileName: string, relDir: string, rootName: string): FileTemplate | null {
  const dot = fileName.lastIndexOf(".");
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  const ext = dot > 0 ? fileName.slice(dot + 1).toLowerCase() : "";
  const dirParts = relDir.split(/[\\/]+/).filter(Boolean);
  const raw = body(fileName, stem, ext, dirParts, rootName);
  if (raw == null) return null;
  const at = raw.indexOf(CUR);
  const before = raw.slice(0, at).split("\n");
  return { text: raw.replace(CUR, ""), line: before.length, col: before[before.length - 1].length + 1 };
}
