import type { Course } from "../types";

const STARTER =
  "#include <iostream>\n" +
  "\n" +
  "int main() {\n" +
  "    // your code here\n" +
  "    return 0;\n" +
  "}";

export const cpp: Course = {
  id: "cpp",
  title: "C++",
  language: "cpp",
  monacoLanguage: "cpp",
  fileName: "main.cpp",
  accent: "#21C48A",
  icon: "symbol-structure",
  blurb: "A quick taste of C++: print text, do some maths and repeat with a loop.",
  level: "starter",
  needs: "A C++ compiler (g++ or clang++)",
  lessons: [
    {
      id: "hello",
      title: "Your first program",
      objective: "Make the computer say hello on the screen.",
      teach: [
        "A C++ program starts with `#include <iostream>`, which brings in the tools for printing. Your code goes inside `int main() { ... }`, and `return 0;` at the end says everything went fine. For now, think of it as the frame every program needs.",
        "`std::cout << \"...\";` sends the text in quotes to the screen. The arrows `<<` point the way the text travels.",
        "`\\n` inside the quotes means \"start a new line\". Each instruction ends with a semicolon `;`.",
      ],
      example:
        "#include <iostream>\n" +
        "\n" +
        "int main() {\n" +
        "    std::cout << \"Hello, world!\\n\";\n" +
        "    std::cout << \"I am learning C++.\\n\";\n" +
        "    return 0;\n" +
        "}",
      exampleOutput: "Hello, world!\nI am learning C++.",
      tryIt: "Change the second message to something about you, then run it again.",
      challenge: {
        task: "Write a program that prints `Hi, I'm Puirkle` on the first line and `Let's code!` on the second line.",
        starter: STARTER,
        expect: { kind: "exact", text: "Hi, I'm Puirkle\nLet's code!" },
        codeChecks: [{ pattern: "std::cout\\s*<<", message: "Use std::cout << to show each line." }],
        hints: [
          "You need two std::cout lines, and each message ends with \\n.",
          "The first line is: std::cout << \"Hi, I'm Puirkle\\n\";",
        ],
        solution:
          "#include <iostream>\n" +
          "\n" +
          "int main() {\n" +
          "    std::cout << \"Hi, I'm Puirkle\\n\";\n" +
          "    std::cout << \"Let's code!\\n\";\n" +
          "    return 0;\n" +
          "}",
      },
    },
    {
      id: "variables-math",
      title: "Variables and maths",
      objective: "Store numbers in variables and do sums with them.",
      teach: [
        "A variable is a box with a name. `int apples = 7;` makes a box for a whole number and puts 7 in it.",
        "You can do maths with `+`, `-`, `*` (times) and `/` (divide). Dividing two `int` numbers keeps only the whole part, so `7 / 2` is `3`. The `%` sign gives what is left over: `7 % 2` is `1`.",
        "You can chain several things with `<<`, like `std::cout << \"Total: \" << apples << \"\\n\";`.",
      ],
      example:
        "#include <iostream>\n" +
        "\n" +
        "int main() {\n" +
        "    int apples = 7;\n" +
        "    int kids = 2;\n" +
        "    std::cout << apples + kids << \"\\n\";\n" +
        "    std::cout << apples / kids << \"\\n\";\n" +
        "    std::cout << \"Left: \" << apples % kids << \"\\n\";\n" +
        "    return 0;\n" +
        "}",
      exampleOutput: "9\n3\nLeft: 1",
      tryIt: "Change `apples` to 10 and guess the answers before you run it again.",
      challenge: {
        task: "Make `int width = 6;` and `int height = 4;`. Print `Area: 24` on the first line and `Perimeter: 20` on the second, letting C++ work out the numbers from the variables.",
        starter: STARTER,
        expect: { kind: "exact", text: "Area: 24\nPerimeter: 20" },
        codeChecks: [
          { pattern: "int\\s+width\\s*=", message: "Make an int variable called width." },
          { pattern: "int\\s+height\\s*=", message: "Make an int variable called height." },
          { pattern: "width\\s*\\*\\s*height", message: "Work out the area with width * height." },
        ],
        hints: [
          "The area is width times height. The perimeter is all four sides added up.",
          "The first line is: std::cout << \"Area: \" << width * height << \"\\n\";",
        ],
        solution:
          "#include <iostream>\n" +
          "\n" +
          "int main() {\n" +
          "    int width = 6;\n" +
          "    int height = 4;\n" +
          "    std::cout << \"Area: \" << width * height << \"\\n\";\n" +
          "    std::cout << \"Perimeter: \" << 2 * (width + height) << \"\\n\";\n" +
          "    return 0;\n" +
          "}",
      },
    },
    {
      id: "for-loop",
      title: "Repeating with for",
      objective: "Repeat code a set number of times with a for loop.",
      teach: [
        "A `for` loop repeats the code inside its `{ }`. It has three parts in the brackets, split by semicolons.",
        "In `for (int i = 1; i <= 3; i++)`: `int i = 1` is where the counter starts, `i <= 3` keeps the loop going while it is true, and `i++` adds 1 to `i` after each round.",
      ],
      example:
        "#include <iostream>\n" +
        "\n" +
        "int main() {\n" +
        "    for (int i = 1; i <= 3; i++) {\n" +
        "        std::cout << \"Step \" << i << \"\\n\";\n" +
        "    }\n" +
        "    return 0;\n" +
        "}",
      exampleOutput: "Step 1\nStep 2\nStep 3",
      tryIt: "Change the 3 to a 6 and run it again.",
      challenge: {
        task: "Use a for loop to print the 2 times table from 1 to 5, one line each, like `2 x 1 = 2` up to `2 x 5 = 10`.",
        starter: STARTER,
        expect: { kind: "exact", text: "2 x 1 = 2\n2 x 2 = 4\n2 x 3 = 6\n2 x 4 = 8\n2 x 5 = 10" },
        codeChecks: [{ pattern: "\\bfor\\s*\\(", message: "Use a for loop to repeat the line." }],
        hints: [
          "Count i from 1 to 5. Each round, print \"2 x \", then i, then \" = \", then 2 * i.",
          "Inside the loop: std::cout << \"2 x \" << i << \" = \" << 2 * i << \"\\n\";",
        ],
        solution:
          "#include <iostream>\n" +
          "\n" +
          "int main() {\n" +
          "    for (int i = 1; i <= 5; i++) {\n" +
          "        std::cout << \"2 x \" << i << \" = \" << 2 * i << \"\\n\";\n" +
          "    }\n" +
          "    return 0;\n" +
          "}",
      },
    },
  ],
};
