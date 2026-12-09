import type { Course } from "../types";

// Java course. Programs run with `java Main.java`, so every program is a `Main` class with a
// `main` method.

const STARTER =
  "public class Main {\n" +
  "    public static void main(String[] args) {\n" +
  "        // your code here\n" +
  "    }\n" +
  "}";

export const java: Course = {
  id: "java",
  title: "Java",
  language: "java",
  monacoLanguage: "java",
  fileName: "Main.java",
  accent: "#E8762B",
  icon: "coffee",
  blurb: "Go from your very first line of Java to loops, methods and arrays. Ten short lessons, one idea at a time.",
  level: "full",
  needs: "JDK 17+",
  lessons: [
    {
      id: "hello",
      title: "Your first program",
      objective: "Make the computer say hello on the screen.",
      teach: [
        "A program is a list of instructions. The computer follows them from top to bottom.",
        "Every Java program lives inside `public class Main { ... }` and starts running inside `public static void main(String[] args) { ... }`. That looks like a lot! For now, think of it as the frame every program needs. Your own code goes in the middle.",
        "`System.out.println(\"...\")` shows the text inside the quotes, then moves to a new line. Each instruction ends with a semicolon `;`.",
      ],
      example:
        "public class Main {\n" +
        "    public static void main(String[] args) {\n" +
        "        System.out.println(\"Hello, world!\");\n" +
        "        System.out.println(\"I am learning Java.\");\n" +
        "    }\n" +
        "}",
      exampleOutput: "Hello, world!\nI am learning Java.",
      tryIt: "Change the second message to something about you, then run it again.",
      challenge: {
        task: "Write a program that prints `Hi, I'm Puirkle` on the first line and `Let's code!` on the second line.",
        starter: STARTER,
        expect: { kind: "exact", text: "Hi, I'm Puirkle\nLet's code!" },
        codeChecks: [{ pattern: "System\\.out\\.println\\(", message: "Use System.out.println() to show each line." }],
        hints: [
          "You need two System.out.println() lines, one for each message, inside the main frame.",
          "The first line is: System.out.println(\"Hi, I'm Puirkle\");",
        ],
        solution:
          "public class Main {\n" +
          "    public static void main(String[] args) {\n" +
          "        System.out.println(\"Hi, I'm Puirkle\");\n" +
          "        System.out.println(\"Let's code!\");\n" +
          "    }\n" +
          "}",
      },
    },
    {
      id: "print-numbers",
      title: "print, println and numbers",
      objective: "Print text on the same line and let Java do some sums.",
      teach: [
        "`System.out.println()` prints and then jumps to a new line. `System.out.print()` prints but stays on the same line, so the next thing you print sits right after it.",
        "Numbers do not need quotes. `System.out.println(7);` prints 7.",
        "If you write a sum without quotes, like `System.out.println(2 + 3);`, Java works it out and prints 5. With quotes, `\"2 + 3\"` is just text and prints exactly as written.",
      ],
      example:
        "public class Main {\n" +
        "    public static void main(String[] args) {\n" +
        "        System.out.print(\"Hello, \");\n" +
        "        System.out.println(\"world!\");\n" +
        "        System.out.println(7);\n" +
        "        System.out.println(2 + 3);\n" +
        "    }\n" +
        "}",
      exampleOutput: "Hello, world!\n7\n5",
      tryIt: "Change `2 + 3` to a bigger sum, like `120 + 45`, and run it again.",
      challenge: {
        task: "Print `Ready, set, go!` on one line, using `print` for `Ready, ` and `set, ` and `println` for `go!`. Then let Java work out `6 + 4` and print the answer on the next line.",
        starter: STARTER,
        expect: { kind: "exact", text: "Ready, set, go!\n10" },
        codeChecks: [
          { pattern: "System\\.out\\.print\\(", message: "Use System.out.print() so the words stay on the same line." },
          { pattern: "println\\(\\s*6\\s*\\+\\s*4\\s*\\)", message: "Let Java do the sum: put 6 + 4 inside println(), without quotes." },
        ],
        hints: [
          "Use print twice and println once for the first line. Remember the space after each comma.",
          "The last line is: System.out.println(6 + 4);",
        ],
        solution:
          "public class Main {\n" +
          "    public static void main(String[] args) {\n" +
          "        System.out.print(\"Ready, \");\n" +
          "        System.out.print(\"set, \");\n" +
          "        System.out.println(\"go!\");\n" +
          "        System.out.println(6 + 4);\n" +
          "    }\n" +
          "}",
      },
    },
    {
      id: "variables",
      title: "Variables",
      objective: "Store a word and a number in variables and print them.",
      teach: [
        "A variable is a box with a name. You put a value in it and use the name later.",
        "In Java you say what kind of box it is. `int` holds a whole number, like `int age = 13;`. `String` holds text, like `String name = \"Sam\";`.",
        "To print what is inside a variable, write its name without quotes: `System.out.println(name);`.",
      ],
      example:
        "public class Main {\n" +
        "    public static void main(String[] args) {\n" +
        "        String name = \"Sam\";\n" +
        "        int age = 13;\n" +
        "        System.out.println(name);\n" +
        "        System.out.println(age);\n" +
        "    }\n" +
        "}",
      exampleOutput: "Sam\n13",
      tryIt: "Put your own name and age in the variables, then run it again.",
      challenge: {
        task: "Make a `String` variable called `pet` that holds `Biscuit`, and an `int` variable called `legs` that holds `4`. Print `pet` on the first line and `legs` on the second.",
        starter: STARTER,
        expect: { kind: "exact", text: "Biscuit\n4" },
        codeChecks: [
          { pattern: "String\\s+pet\\s*=", message: "Make a String variable called pet." },
          { pattern: "int\\s+legs\\s*=", message: "Make an int variable called legs." },
          { pattern: "println\\(\\s*pet\\s*\\)", message: "Print the pet variable by its name, without quotes." },
          { pattern: "println\\(\\s*legs\\s*\\)", message: "Print the legs variable by its name, without quotes." },
        ],
        hints: [
          "First make the two variables, then print each one by its name.",
          "Start with: String pet = \"Biscuit\";",
        ],
        solution:
          "public class Main {\n" +
          "    public static void main(String[] args) {\n" +
          "        String pet = \"Biscuit\";\n" +
          "        int legs = 4;\n" +
          "        System.out.println(pet);\n" +
          "        System.out.println(legs);\n" +
          "    }\n" +
          "}",
      },
    },
    {
      id: "math",
      title: "Doing maths",
      objective: "Add, subtract, multiply and divide with whole numbers.",
      teach: [
        "Java can do maths with `+`, `-`, `*` (times) and `/` (divide).",
        "When you divide two `int` numbers, Java keeps only the whole part. So `17 / 5` is `3`, not 3.4.",
        "The `%` sign gives the remainder, what is left over. `17 % 5` is `2`, because 5 goes into 17 three times with 2 left.",
      ],
      example:
        "public class Main {\n" +
        "    public static void main(String[] args) {\n" +
        "        int a = 17;\n" +
        "        int b = 5;\n" +
        "        System.out.println(a + b);\n" +
        "        System.out.println(a * b);\n" +
        "        System.out.println(a / b);\n" +
        "        System.out.println(a % b);\n" +
        "    }\n" +
        "}",
      exampleOutput: "22\n85\n3\n2",
      tryIt: "Change `a` to 20 and guess the four answers before you run it again.",
      challenge: {
        task: "There are 23 cookies and 4 friends. Print how many cookies each friend gets, then on the next line print how many are left over.",
        starter: STARTER,
        expect: { kind: "exact", text: "5\n3" },
        codeChecks: [
          { pattern: "\\w\\s*/\\s*\\w", message: "Use / to share the cookies out." },
          { pattern: "\\w\\s*%\\s*\\w", message: "Use % to find what is left over." },
        ],
        hints: [
          "Divide with / for the first answer and use % for the second.",
          "You could make int cookies = 23; and int friends = 4; then print cookies / friends.",
        ],
        solution:
          "public class Main {\n" +
          "    public static void main(String[] args) {\n" +
          "        int cookies = 23;\n" +
          "        int friends = 4;\n" +
          "        System.out.println(cookies / friends);\n" +
          "        System.out.println(cookies % friends);\n" +
          "    }\n" +
          "}",
      },
    },
    {
      id: "join-text",
      title: "Joining text",
      objective: "Glue text and variables together into one sentence.",
      teach: [
        "The `+` sign also joins text. `\"Hi, \" + name` sticks the two parts together into one piece of text.",
        "You can join numbers onto text too: `\"Score: \" + score` gives `Score: 42`.",
        "Be careful with sums inside text. `\"Age: \" + age + 1` joins a 1 on the end, so 14 becomes `141`. Put the sum in brackets, `(age + 1)`, so Java adds first.",
      ],
      example:
        "public class Main {\n" +
        "    public static void main(String[] args) {\n" +
        "        String name = \"Mia\";\n" +
        "        int score = 42;\n" +
        "        System.out.println(\"Hi, \" + name + \"!\");\n" +
        "        System.out.println(\"Score: \" + score);\n" +
        "    }\n" +
        "}",
      exampleOutput: "Hi, Mia!\nScore: 42",
      tryIt: "Change the name and the score, then run it again.",
      challenge: {
        task: "Make `String name = \"Alex\";` and `int age = 14;`. Print `Alex is 14 years old.` and then `Next year Alex will be 15.` using the variables, and work out 15 with `(age + 1)`.",
        starter: STARTER,
        expect: { kind: "exact", text: "Alex is 14 years old.\nNext year Alex will be 15." },
        codeChecks: [
          { pattern: "\\bname\\s*\\+", message: "Join the name variable to the text with +." },
          { pattern: "\\(\\s*age\\s*\\+\\s*1\\s*\\)", message: "Work out next year's age with (age + 1) in brackets." },
        ],
        hints: [
          "Join pieces with +, and remember the spaces inside the quotes, like \" is \".",
          "The first line is: System.out.println(name + \" is \" + age + \" years old.\");",
        ],
        solution:
          "public class Main {\n" +
          "    public static void main(String[] args) {\n" +
          "        String name = \"Alex\";\n" +
          "        int age = 14;\n" +
          "        System.out.println(name + \" is \" + age + \" years old.\");\n" +
          "        System.out.println(\"Next year \" + name + \" will be \" + (age + 1) + \".\");\n" +
          "    }\n" +
          "}",
      },
    },
    {
      id: "if-else",
      title: "Making choices with if",
      objective: "Let the program choose what to do with if and else.",
      teach: [
        "`if` checks a question that is true or false. If it is true, the code inside its `{ }` runs.",
        "`else` is the other path. Its code runs when the question is false.",
        "You can compare with `>` (bigger), `<` (smaller), `>=` (bigger or equal), `<=` (smaller or equal) and `==` (equal). Note the double `==` for checking if two things are the same.",
      ],
      example:
        "public class Main {\n" +
        "    public static void main(String[] args) {\n" +
        "        int temp = 25;\n" +
        "        if (temp > 20) {\n" +
        "            System.out.println(\"Shorts weather!\");\n" +
        "        } else {\n" +
        "            System.out.println(\"Grab a jumper.\");\n" +
        "        }\n" +
        "    }\n" +
        "}",
      exampleOutput: "Shorts weather!",
      tryIt: "Change `temp` to 12 and run it again. Which message do you get now?",
      challenge: {
        task: "Make `int score = 72;`. If the score is 50 or more, print `You passed!`. Otherwise print `Try again.`",
        starter: STARTER,
        expect: { kind: "exact", text: "You passed!" },
        codeChecks: [
          { pattern: "\\bif\\s*\\(", message: "Use if to check the score." },
          { pattern: "\\belse\\b", message: "Use else for the Try again. message." },
        ],
        hints: [
          "\"50 or more\" is written score >= 50.",
          "Start with: if (score >= 50) {",
        ],
        solution:
          "public class Main {\n" +
          "    public static void main(String[] args) {\n" +
          "        int score = 72;\n" +
          "        if (score >= 50) {\n" +
          "            System.out.println(\"You passed!\");\n" +
          "        } else {\n" +
          "            System.out.println(\"Try again.\");\n" +
          "        }\n" +
          "    }\n" +
          "}",
      },
    },
    {
      id: "for-loops",
      title: "Repeating with for",
      objective: "Repeat code a set number of times with a for loop.",
      teach: [
        "A `for` loop repeats the code inside its `{ }`. It has three parts in the brackets, split by semicolons.",
        "In `for (int i = 1; i <= 3; i++)`: `int i = 1` is where the counter starts, `i <= 3` keeps the loop going while it is true, and `i++` adds 1 to `i` after each round.",
        "To count down instead, start high and use `i--` to take 1 away each round.",
      ],
      example:
        "public class Main {\n" +
        "    public static void main(String[] args) {\n" +
        "        for (int i = 1; i <= 3; i++) {\n" +
        "            System.out.println(\"Lap \" + i);\n" +
        "        }\n" +
        "        System.out.println(\"Done!\");\n" +
        "    }\n" +
        "}",
      exampleOutput: "Lap 1\nLap 2\nLap 3\nDone!",
      tryIt: "Change the 3 to a 5 and run it again.",
      challenge: {
        task: "Use a for loop to count down from 5 to 1, one number per line. After the loop, print `Liftoff!`.",
        starter: STARTER,
        expect: { kind: "exact", text: "5\n4\n3\n2\n1\nLiftoff!" },
        codeChecks: [{ pattern: "\\bfor\\s*\\(", message: "Use a for loop to count down." }],
        hints: [
          "Start the counter at 5, keep going while it is 1 or more, and use i-- each round.",
          "The loop starts with: for (int i = 5; i >= 1; i--) {",
        ],
        solution:
          "public class Main {\n" +
          "    public static void main(String[] args) {\n" +
          "        for (int i = 5; i >= 1; i--) {\n" +
          "            System.out.println(i);\n" +
          "        }\n" +
          "        System.out.println(\"Liftoff!\");\n" +
          "    }\n" +
          "}",
      },
    },
    {
      id: "while-loops",
      title: "Repeating with while",
      objective: "Keep repeating code for as long as something is true.",
      teach: [
        "A `while` loop checks a question before each round. While the answer is true, it runs the code inside its `{ }` again.",
        "Something inside the loop must change, or the question stays true forever and the loop never stops.",
        "`while` is handy when you do not know how many rounds you need, only when to stop.",
      ],
      example:
        "public class Main {\n" +
        "    public static void main(String[] args) {\n" +
        "        int coins = 1;\n" +
        "        while (coins < 50) {\n" +
        "            System.out.println(coins);\n" +
        "            coins = coins * 3;\n" +
        "        }\n" +
        "    }\n" +
        "}",
      exampleOutput: "1\n3\n9\n27",
      tryIt: "Change the 50 to 1000 and guess the last number before you run it again.",
      challenge: {
        task: "Start a number at 1. Use a while loop to print it and then double it, for as long as it is 100 or less. The output should be 1, 2, 4, 8, 16, 32 and 64, one per line.",
        starter: STARTER,
        expect: { kind: "exact", text: "1\n2\n4\n8\n16\n32\n64" },
        codeChecks: [{ pattern: "\\bwhile\\s*\\(", message: "Use a while loop to repeat." }],
        hints: [
          "Make int n = 1; then loop while n <= 100. Inside, print n and then double it.",
          "Inside the loop: System.out.println(n); then n = n * 2;",
        ],
        solution:
          "public class Main {\n" +
          "    public static void main(String[] args) {\n" +
          "        int n = 1;\n" +
          "        while (n <= 100) {\n" +
          "            System.out.println(n);\n" +
          "            n = n * 2;\n" +
          "        }\n" +
          "    }\n" +
          "}",
      },
    },
    {
      id: "methods",
      title: "Making your own methods",
      objective: "Write a method that takes numbers in and gives an answer back.",
      teach: [
        "A method is a named piece of code you can use again and again. You write it once inside the class, next to `main`, and then call it by its name.",
        "In `static int square(int n)`, `int n` is a parameter: the value you hand in. The `int` before the name means the method gives back a whole number.",
        "`return` sends the answer back to where the method was called. A method that gives nothing back uses `void` instead of `int`, just like `main`.",
      ],
      example:
        "public class Main {\n" +
        "    static int square(int n) {\n" +
        "        return n * n;\n" +
        "    }\n" +
        "\n" +
        "    public static void main(String[] args) {\n" +
        "        System.out.println(square(4));\n" +
        "        System.out.println(square(9));\n" +
        "    }\n" +
        "}",
      exampleOutput: "16\n81",
      tryIt: "Add a line that prints `square(12)` and run it again.",
      challenge: {
        task: "Write a method `static int area(int width, int height)` that returns `width * height`. In `main`, print `area(3, 4)` and then `area(10, 5)`.",
        starter:
          "public class Main {\n" +
          "    // write your area method here\n" +
          "\n" +
          "    public static void main(String[] args) {\n" +
          "        // your code here\n" +
          "    }\n" +
          "}",
        expect: { kind: "exact", text: "12\n50" },
        codeChecks: [
          { pattern: "static\\s+int\\s+area\\s*\\(", message: "Make a method that starts with static int area(...)." },
          { pattern: "\\breturn\\b", message: "Use return to give the answer back." },
          { pattern: "area\\s*\\(\\s*3\\s*,\\s*4\\s*\\)", message: "Call your method in main, like area(3, 4)." },
        ],
        hints: [
          "The method goes inside the class but outside main. Two parameters are split by a comma.",
          "Inside the method: return width * height; In main: System.out.println(area(3, 4));",
        ],
        solution:
          "public class Main {\n" +
          "    static int area(int width, int height) {\n" +
          "        return width * height;\n" +
          "    }\n" +
          "\n" +
          "    public static void main(String[] args) {\n" +
          "        System.out.println(area(3, 4));\n" +
          "        System.out.println(area(10, 5));\n" +
          "    }\n" +
          "}",
      },
    },
    {
      id: "arrays",
      title: "Arrays",
      objective: "Keep many values in one array and loop over them.",
      teach: [
        "An array holds a row of values of the same kind. `int[] scores = {7, 4, 9};` makes an array of three whole numbers.",
        "Each value has a position number called an index, and counting starts at 0. So `scores[0]` is 7 and `scores[2]` is 9.",
        "`scores.length` tells you how many values there are. A `for` loop from `0` while `i < scores.length` visits every value.",
      ],
      example:
        "public class Main {\n" +
        "    public static void main(String[] args) {\n" +
        "        int[] scores = {7, 4, 9};\n" +
        "        System.out.println(scores[0]);\n" +
        "        System.out.println(scores.length);\n" +
        "        for (int i = 0; i < scores.length; i++) {\n" +
        "            System.out.println(scores[i]);\n" +
        "        }\n" +
        "    }\n" +
        "}",
      exampleOutput: "7\n3\n7\n4\n9",
      tryIt: "Add a fourth number to the array and run it again. What changes?",
      challenge: {
        task: "Make a `String` array called `fruits` with `apple`, `banana` and `cherry`. Use a for loop to print `I like apple`, `I like banana` and `I like cherry`, one per line. Then use `fruits.length` to print `3 fruits`.",
        starter: STARTER,
        expect: { kind: "exact", text: "I like apple\nI like banana\nI like cherry\n3 fruits" },
        codeChecks: [
          { pattern: "String\\s*\\[\\s*\\]\\s*fruits\\s*=", message: "Make a String array: String[] fruits = {...};" },
          { pattern: "\\bfor\\s*\\(", message: "Use a for loop to print each fruit." },
          { pattern: "fruits\\.length", message: "Use fruits.length to count the fruits." },
        ],
        hints: [
          "Inside the loop, fruits[i] is the fruit for this round. Join it onto \"I like \" with +.",
          "The loop starts with: for (int i = 0; i < fruits.length; i++) {",
        ],
        solution:
          "public class Main {\n" +
          "    public static void main(String[] args) {\n" +
          "        String[] fruits = {\"apple\", \"banana\", \"cherry\"};\n" +
          "        for (int i = 0; i < fruits.length; i++) {\n" +
          "            System.out.println(\"I like \" + fruits[i]);\n" +
          "        }\n" +
          "        System.out.println(fruits.length + \" fruits\");\n" +
          "    }\n" +
          "}",
      },
    },
  ],
};
