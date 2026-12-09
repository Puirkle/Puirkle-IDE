import type { Course } from "../types";

// HTML & CSS course. The page is rendered in a preview, so there is no printed output and
// challenges are checked against the rendered page (kind "dom").

export const htmlcss: Course = {
  id: "htmlcss",
  title: "HTML & CSS",
  language: "html",
  monacoLanguage: "html",
  fileName: "index.html",
  accent: "#07C3F2",
  icon: "globe",
  blurb: "Build your own little web page: headings, lists, links and a splash of colour.",
  level: "starter",
  needs: "Nothing extra: the page shows right here",
  lessons: [
    {
      id: "headings",
      title: "Headings and paragraphs",
      objective: "Make a web page with a big heading and some text.",
      teach: [
        "Web pages are written in HTML. HTML uses tags in angle brackets to say what each part of the page is.",
        "Most tags come in pairs: an opening tag like `<p>` and a closing tag with a slash, like `</p>`. The text goes in between.",
        "`<h1>` is the biggest heading, for the title of your page. `<h2>` is a smaller heading. `<p>` is a paragraph of normal text.",
      ],
      example: "<h1>My page</h1>\n<p>Hello! This is my first web page.</p>",
      tryIt: "Change the heading to your name and see the page update.",
      challenge: {
        task: "Make a page with an `<h1>` heading that says `About me`, followed by two paragraphs (`<p>`) about you.",
        starter: "",
        expect: {
          kind: "dom",
          checks: [
            { selector: "h1", text: "About me", message: "Add an <h1> heading that says About me." },
            { selector: "p", message: "Add a paragraph with <p> and </p>." },
            { selector: "p ~ p", message: "Add a second paragraph, so there are two <p> tags." },
          ],
        },
        hints: [
          "You need three lines: one <h1> and two <p>. Remember to close each tag.",
          "Start with: <h1>About me</h1>",
        ],
        solution: "<h1>About me</h1>\n<p>I like drawing and music.</p>\n<p>I am learning to code.</p>",
      },
    },
    {
      id: "lists-links",
      title: "Lists and links",
      objective: "Add a bullet list and a link to another website.",
      teach: [
        "`<ul>` makes a bullet list. Each item goes inside its own `<li>` tag, and all the `<li>` tags sit inside the `<ul>`.",
        "`<a>` makes a link. The web address goes in `href=\"...\"`, and the text between the tags is what people click on.",
        "Putting tags inside other tags is called nesting. Indenting the inner tags with spaces makes it easier to read.",
      ],
      example:
        "<h1>My games</h1>\n" +
        "<ul>\n" +
        "    <li>Chess</li>\n" +
        "    <li>Football</li>\n" +
        "</ul>\n" +
        "<a href=\"https://example.com\">Example site</a>",
      tryIt: "Add a third game to the list and see it appear.",
      challenge: {
        task: "Make a bullet list (`<ul>`) of three foods you like. Below it, add a link to `https://www.wikipedia.org` with the text `Wikipedia`.",
        starter: "",
        expect: {
          kind: "dom",
          checks: [
            { selector: "ul > li", message: "Make a list with <ul> and put each food in an <li>." },
            { selector: "ul > li:nth-child(3)", message: "Your list needs three <li> items." },
            { selector: "a[href*=\"wikipedia.org\"]", message: "Add a link with href=\"https://www.wikipedia.org\"." },
            { selector: "a[href*=\"wikipedia.org\"]", text: "Wikipedia", message: "The link text should say Wikipedia." },
          ],
        },
        hints: [
          "Put three <li> lines inside <ul> and </ul>, then add an <a> tag after the list.",
          "The link is: <a href=\"https://www.wikipedia.org\">Wikipedia</a>",
        ],
        solution:
          "<ul>\n" +
          "    <li>Pizza</li>\n" +
          "    <li>Pancakes</li>\n" +
          "    <li>Mango</li>\n" +
          "</ul>\n" +
          "<a href=\"https://www.wikipedia.org\">Wikipedia</a>",
      },
    },
    {
      id: "css",
      title: "Style with CSS",
      objective: "Use CSS to change colours and text size on your page.",
      teach: [
        "CSS changes how a page looks. You can write it inside a `<style>` block at the top of the page.",
        "A CSS rule starts with what to style, like `h1`, then the settings go between `{ }`. Each setting is a name, a colon, a value and a semicolon, like `color: purple;`.",
        "`color` sets the text colour, `font-size` sets how big the text is (for example `40px`), and `background` sets the colour behind it. Use `body` to style the whole page.",
      ],
      example:
        "<style>\n" +
        "    h1 { color: purple; font-size: 48px; }\n" +
        "    body { background: lightyellow; }\n" +
        "</style>\n" +
        "<h1>Hello, style!</h1>",
      tryIt: "Change `purple` to `green` and `48px` to `24px`, and watch the heading change.",
      challenge: {
        task: "Make an `<h1>` that says `My style`. With a `<style>` block, make the heading `red` with a `font-size` of `40px`, and give the whole page (`body`) a `lightblue` background.",
        starter: "",
        expect: {
          kind: "dom",
          checks: [
            { selector: "h1", text: "My style", message: "Add an <h1> heading that says My style." },
            { selector: "h1", style: { prop: "color", value: "rgb\\(255, 0, 0\\)" }, message: "Make the h1 red with color: red;" },
            { selector: "h1", style: { prop: "font-size", value: "^40px$" }, message: "Set the h1 size with font-size: 40px;" },
            {
              selector: "body",
              style: { prop: "background-color", value: "rgb\\(173, 216, 230\\)" },
              message: "Give the body a light blue background with background: lightblue;",
            },
          ],
        },
        hints: [
          "You need two rules in the <style> block: one for h1 and one for body.",
          "The h1 rule is: h1 { color: red; font-size: 40px; }",
        ],
        solution:
          "<style>\n" +
          "    h1 { color: red; font-size: 40px; }\n" +
          "    body { background: lightblue; }\n" +
          "</style>\n" +
          "<h1>My style</h1>",
      },
    },
  ],
};
