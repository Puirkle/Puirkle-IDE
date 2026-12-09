import type { Course } from "../types";

export const javascript: Course = {
  id: "javascript",
  title: "JavaScript",
  language: "javascript",
  monacoLanguage: "javascript",
  fileName: "main.js",
  accent: "#D9A800",
  icon: "symbol-event",
  blurb: "Write real JavaScript programs and run them with Node.js, from your first line to loops, functions and arrays.",
  level: "full",
  needs: "Node.js",
  lessons: [
    {
      id: "hello",
      title: "Your first program",
      objective: "Make the computer say hello on the screen.",
      teach: [
        "A program is a list of instructions. The computer follows them from top to bottom.",
        "`console.log()` shows whatever you put inside the brackets. Text goes inside quotes, like `\"Hello\"`.",
        "Each `console.log()` starts a new line. You can end each line with a semicolon `;`.",
      ],
      example: 'console.log("Hello, world!");\nconsole.log("I am learning JavaScript.");',
      exampleOutput: "Hello, world!\nI am learning JavaScript.",
      tryIt: "Change the second message to something about you, then run it again.",
      challenge: {
        task: "Write a program that prints `Hi, I'm Puirkle` on the first line and `Let's code!` on the second line.",
        starter: "",
        expect: { kind: "exact", text: "Hi, I'm Puirkle\nLet's code!" },
        codeChecks: [{ pattern: "console\\.log\\(", message: "Use console.log() to show each line." }],
        hints: [
          "You need two console.log() lines, one for each message.",
          "The first line is: console.log(\"Hi, I'm Puirkle\");",
        ],
        solution: "console.log(\"Hi, I'm Puirkle\");\nconsole.log(\"Let's code!\");",
      },
    },
    {
      id: "text-numbers",
      title: "Text and numbers",
      objective: "See the difference between text in quotes and numbers JavaScript can work with.",
      teach: [
        "Text in quotes is called a string. JavaScript prints it exactly as you wrote it.",
        "Numbers do not need quotes. If you write `console.log(10 + 5)`, JavaScript does the math first and shows `15`.",
        "But `console.log(\"10 + 5\")` is just text, so it shows `10 + 5` without adding anything.",
      ],
      example: 'console.log("My score");\nconsole.log(42);\nconsole.log(10 + 5);\nconsole.log("10 + 5");',
      exampleOutput: "My score\n42\n15\n10 + 5",
      tryIt: "Change `10 + 5` to `100 + 23` in both places and see which one gets added up.",
      challenge: {
        task: "Print the text `7 + 8 =` on the first line. On the second line, let JavaScript work out 7 + 8 and print the answer.",
        starter: "",
        expect: { kind: "exact", text: "7 + 8 =\n15" },
        codeChecks: [
          {
            pattern: "console\\.log\\(\\s*7\\s*\\+\\s*8\\s*\\)",
            message: "Let JavaScript do the math: put 7 + 8 inside console.log() without quotes.",
          },
        ],
        hints: [
          "The first line is text, so it needs quotes. The second line is math, so it needs no quotes.",
          "The second line is: console.log(7 + 8);",
        ],
        solution: 'console.log("7 + 8 =");\nconsole.log(7 + 8);',
      },
    },
    {
      id: "variables",
      title: "Variables",
      objective: "Store values in variables and print them.",
      teach: [
        "A variable is a name that holds a value, like a labelled box. You make one with `let`, like `let age = 13;`.",
        "When you use the name later, JavaScript uses the value inside it. `console.log(age)` shows `13`. No quotes around the name!",
        "You can put a new value in a variable later with `=`. Only write `let` the first time.",
      ],
      example:
        'let name = "Sam";\nlet age = 13;\nconsole.log(name);\nconsole.log(age);\nage = 14;\nconsole.log(age);',
      exampleOutput: "Sam\n13\n14",
      tryIt: "Put your own name in `name` and run it again.",
      challenge: {
        task: "Make a variable `animal` that holds `\"cat\"` and a variable `legs` that holds `4`. Then print `animal` and `legs`, each on its own line.",
        starter: "",
        expect: { kind: "exact", text: "cat\n4" },
        codeChecks: [
          { pattern: "\\b(let|const|var)\\s+animal\\b", message: "Make a variable with let animal = ..." },
          { pattern: "\\b(let|const|var)\\s+legs\\b", message: "Make a variable with let legs = ..." },
          { pattern: "console\\.log\\(\\s*animal\\s*\\)", message: "Print the variable: console.log(animal), with no quotes." },
          { pattern: "console\\.log\\(\\s*legs\\s*\\)", message: "Print the variable: console.log(legs), with no quotes." },
        ],
        hints: [
          "First make the two variables with let, then print them by name.",
          "Start with: let animal = \"cat\";",
        ],
        solution: 'let animal = "cat";\nlet legs = 4;\nconsole.log(animal);\nconsole.log(legs);',
      },
    },
    {
      id: "math",
      title: "Math with numbers",
      objective: "Use JavaScript to add, subtract, multiply and divide.",
      teach: [
        "JavaScript can do math: `+` adds, `-` subtracts, `*` multiplies and `/` divides.",
        "You can do math with variables too. If `a` is `12` and `b` is `5`, then `a + b` is `17`.",
        "Dividing with `/` can give a number with a decimal point, like `2.4`.",
      ],
      example:
        "let a = 12;\nlet b = 5;\nconsole.log(a + b);\nconsole.log(a - b);\nconsole.log(a * b);\nconsole.log(a / b);",
      exampleOutput: "17\n7\n60\n2.4",
      tryIt: "Change `b` to `4` and guess the answers before you run it.",
      challenge: {
        task: "A pizza has 8 slices. Make `slices` hold 8 and `eaten` hold `3 * 2` (3 friends eat 2 slices each). Print `eaten`, then print how many slices are left.",
        starter: "",
        expect: { kind: "exact", text: "6\n2" },
        codeChecks: [
          { pattern: "\\b(let|const|var)\\s+slices\\b", message: "Make a variable called slices." },
          { pattern: "\\b(let|const|var)\\s+eaten\\b", message: "Make a variable called eaten." },
          { pattern: "slices\\s*-\\s*eaten", message: "Work out the slices left with slices - eaten." },
        ],
        hints: [
          "Slices left means all the slices minus the eaten ones.",
          "The last line is: console.log(slices - eaten);",
        ],
        solution: "let slices = 8;\nlet eaten = 3 * 2;\nconsole.log(eaten);\nconsole.log(slices - eaten);",
      },
    },
    {
      id: "strings",
      title: "Joining text",
      objective: "Build sentences from text and variables.",
      teach: [
        "You can join strings with `+`, like `\"Hi \" + name`. Remember to add a space inside the quotes.",
        "A template literal is an easier way. Use backticks instead of quotes, and put variables inside `${ }`, like `${age}`.",
        "The backtick key is usually at the top left of your keyboard, under Esc.",
      ],
      example:
        'let name = "Ana";\nlet age = 12;\nconsole.log("Hi " + name);\nconsole.log(`${name} is ${age} years old.`);',
      exampleOutput: "Hi Ana\nAna is 12 years old.",
      tryIt: "Change `name` and `age` to your own and run it again.",
      challenge: {
        task: "Make `game` hold `\"chess\"` and `hours` hold `3`. Use a template literal to print `I play chess for 3 hours.`",
        starter: "",
        expect: { kind: "exact", text: "I play chess for 3 hours." },
        codeChecks: [
          { pattern: "`", message: "Use a template literal: wrap the text in backticks `like this`." },
          { pattern: "\\$\\{\\s*game\\s*\\}", message: "Put ${game} inside the template literal." },
          { pattern: "\\$\\{\\s*hours\\s*\\}", message: "Put ${hours} inside the template literal." },
        ],
        hints: [
          "Make the two variables first, then print one template literal.",
          "The last line starts like this: console.log(`I play ${game} ...",
        ],
        solution: 'let game = "chess";\nlet hours = 3;\nconsole.log(`I play ${game} for ${hours} hours.`);',
      },
    },
    {
      id: "if-else",
      title: "Making decisions",
      objective: "Use if and else to choose what the program does.",
      teach: [
        "`if` checks if something is true. The check goes in round brackets, and the code to run goes in curly brackets `{ }`.",
        "`else` runs when the check is false. We push the lines inside `{ }` in with 4 spaces so they are easy to read.",
        "You can compare with `>` (bigger), `<` (smaller), `>=`, `<=`, `===` (equal) and `!==` (not equal).",
      ],
      example:
        'let score = 75;\nif (score >= 50) {\n    console.log("You passed!");\n} else {\n    console.log("Try again.");\n}',
      exampleOutput: "You passed!",
      tryIt: "Change `score` to `30` and run it again.",
      challenge: {
        task: "Make `temp` hold `30`. If `temp` is more than 25, print `It is hot.`, otherwise print `It is cool.`",
        starter: "",
        expect: { kind: "exact", text: "It is hot." },
        codeChecks: [
          { pattern: "temp\\s*=\\s*30", message: "Start with let temp = 30;" },
          { pattern: "\\bif\\b", message: "Use if to check the temperature." },
          { pattern: "\\belse\\b", message: "Use else for the other message." },
        ],
        hints: [
          "\"More than\" is the > sign. Each part needs its own curly brackets.",
          "The check is: if (temp > 25) {",
        ],
        solution:
          'let temp = 30;\nif (temp > 25) {\n    console.log("It is hot.");\n} else {\n    console.log("It is cool.");\n}',
      },
    },
    {
      id: "for-loops",
      title: "Repeating with for",
      objective: "Use a for loop to repeat lines and count.",
      teach: [
        "A loop repeats code so you do not have to write it again and again.",
        "`for (let i = 1; i <= 3; i++)` has three parts: start `i` at 1, keep going while `i <= 3`, and add 1 to `i` after each round.",
        "`i++` is a short way to write `i = i + 1`.",
      ],
      example: "for (let i = 1; i <= 3; i++) {\n    console.log(i);\n}\nconsole.log(\"Done\");",
      exampleOutput: "1\n2\n3\nDone",
      tryIt: "Change the 3 to 6 and run it again.",
      challenge: {
        task: "Use a for loop to print the numbers 1 to 5, each on its own line. After the loop, print `Go!`.",
        starter: "",
        expect: { kind: "exact", text: "1\n2\n3\n4\n5\nGo!" },
        codeChecks: [
          { pattern: "\\bfor\\b", message: "Use a for loop to print the numbers." },
          {
            pattern: "(console\\.log\\([^\\n]*\\n[^\\n]*){5}",
            must: false,
            message: "Let the loop do the work instead of writing many console.log() lines.",
          },
        ],
        hints: [
          "Start i at 1 and keep going while i <= 5. Put the Go! line after the closing }.",
          "The loop starts with: for (let i = 1; i <= 5; i++) {",
        ],
        solution: 'for (let i = 1; i <= 5; i++) {\n    console.log(i);\n}\nconsole.log("Go!");',
      },
    },
    {
      id: "while-loops",
      title: "Repeating with while",
      objective: "Use a while loop that keeps going until a check is false.",
      teach: [
        "A `while` loop repeats as long as its check is true.",
        "Something inside the loop must change, or the loop never stops. Here `count` gets 1 smaller each time.",
        "When the check is false, JavaScript carries on with the lines after the loop.",
      ],
      example:
        'let count = 3;\nwhile (count > 0) {\n    console.log(count);\n    count = count - 1;\n}\nconsole.log("Liftoff!");',
      exampleOutput: "3\n2\n1\nLiftoff!",
      tryIt: "Start `count` at 5 and run it again.",
      challenge: {
        task: "Start with `n` holding 2. While `n` is less than 100, print `n` and then double it. You should see 2, 4, 8, 16, 32 and 64.",
        starter: "",
        expect: { kind: "exact", text: "2\n4\n8\n16\n32\n64" },
        codeChecks: [{ pattern: "\\bwhile\\b", message: "Use a while loop." }],
        hints: [
          "Inside the loop, print n first, then make it twice as big.",
          "The loop starts with: while (n < 100) {",
        ],
        solution: "let n = 2;\nwhile (n < 100) {\n    console.log(n);\n    n = n * 2;\n}",
      },
    },
    {
      id: "functions",
      title: "Functions",
      objective: "Write your own function that takes a value and gives an answer back.",
      teach: [
        "A function is a small program with a name. You make one with `function`, then use it as many times as you like.",
        "The value in the brackets is a parameter. It is like a variable that gets filled in when you call the function.",
        "`return` sends an answer back. Then you can print it or store it.",
      ],
      example:
        'function greet(name) {\n    return "Hello, " + name + "!";\n}\n\nconsole.log(greet("Mia"));\nconsole.log(greet("Leo"));',
      exampleOutput: "Hello, Mia!\nHello, Leo!",
      tryIt: "Call `greet` one more time with your own name.",
      challenge: {
        task: "Write a function `square(n)` that returns `n * n`. Then print `square(3)` and `square(7)`, each on its own line.",
        starter: "",
        expect: { kind: "exact", text: "9\n49" },
        codeChecks: [
          { pattern: "function\\s+square\\s*\\(", message: "Define the function with function square(n) { ... }" },
          { pattern: "\\breturn\\b", message: "Use return to give the answer back." },
          { pattern: "square\\(\\s*7\\s*\\)", message: "Call your function with square(7)." },
        ],
        hints: [
          "First write the function, then call it inside console.log().",
          "The function is:\nfunction square(n) {\n    return n * n;\n}",
        ],
        solution: "function square(n) {\n    return n * n;\n}\n\nconsole.log(square(3));\nconsole.log(square(7));",
      },
    },
    {
      id: "arrays",
      title: "Arrays",
      objective: "Keep many values in one array, add to it, and loop over it.",
      teach: [
        "An array holds many values in order. Write them in square brackets: `let fruits = [\"apple\", \"pear\"];`.",
        "Each item has a position number called an index. Counting starts at 0, so `fruits[0]` is the first item.",
        "`fruits.push(\"plum\")` adds an item to the end. `fruits.length` tells you how many items there are.",
        "A `for...of` loop visits every item: `for (const fruit of fruits)`.",
      ],
      example:
        'let fruits = ["apple", "pear"];\nfruits.push("plum");\nconsole.log(fruits[0]);\nconsole.log(fruits.length);\nfor (const fruit of fruits) {\n    console.log(fruit);\n}',
      exampleOutput: "apple\n3\napple\npear\nplum",
      tryIt: "Print `fruits[2]` too. Which fruit is at index 2?",
      challenge: {
        task: "Make an array `colors` with `\"red\"`, `\"green\"` and `\"blue\"`. Push `\"yellow\"`. Use a for loop to print every color, then print how many colors are in the array.",
        starter: "",
        expect: { kind: "exact", text: "red\ngreen\nblue\nyellow\n4" },
        codeChecks: [
          { pattern: "colors\\s*=\\s*\\[", message: "Make the array with square brackets: let colors = [...];" },
          { pattern: "\\.push\\(", message: "Use push() to add yellow." },
          { pattern: "\\bfor\\b", message: "Use a for loop to print the colors." },
          { pattern: "\\.length\\b", message: "Use .length to count the colors." },
        ],
        hints: [
          "Make the array, push, loop, and finally print colors.length after the loop.",
          "The loop is:\nfor (const color of colors) {\n    console.log(color);\n}",
        ],
        solution:
          'let colors = ["red", "green", "blue"];\ncolors.push("yellow");\nfor (const color of colors) {\n    console.log(color);\n}\nconsole.log(colors.length);',
      },
    },
  ],
};
