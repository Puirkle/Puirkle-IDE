// Run with: npm run test:run
import { javaMainInText } from "./javaMain";

let failed = 0;
function check(name: string, text: string, path: string, want: string | null) {
  const got = javaMainInText(text, path)?.class_name ?? null;
  if (got === want) console.log(`ok   ${name}`);
  else (failed++, console.log(`FAIL ${name}: got ${got}, want ${want}`));
}

check("plain main", "public class Umarace {\n  public static void main(String[] args) {}\n}", "C:\\p\\Umarace.java", "Umarace");
check("package", "package uma.race;\npublic class UmaMusumeRaceSimulator {\n  public static void main(String... a) {}\n}", "C:\\p\\uma\\race\\UmaMusumeRaceSimulator.java", "uma.race.UmaMusumeRaceSimulator");
check("static public", "class A {\n  static public void main(String args[]) {}\n}", "C:\\p\\A.java", "A");
check("final args + throws", "public class B {\n  public static void main(final String[] args) throws Exception {}\n}", "/p/B.java", "B");
check("main in other top-level class", "class Horse {}\nclass Race {\n  public static void main(String[] a) {}\n}", "C:\\p\\Umarace.java", "Race");
check("nested class before main", "public class Sim {\n  static class Horse {}\n  public static void main(String[] a) {}\n}", "C:\\p\\Sim.java", "Sim");
check("Java 25 compact file", "void main() {\n  IO.println(\"hi\");\n}", "C:\\p\\Hello.java", "Hello");
check("main only in a comment", "public class C {\n  // public static void main(String[] a) {}\n}", "C:\\p\\C.java", null);
check("main only in a string", "public class D {\n  String s = \"\\n void main() {\";\n}", "C:\\p\\D.java", null);
check("no main", "public class Horse { int speed; }", "C:\\p\\Horse.java", null);

if (failed) {
  console.log(`${failed} failed`);
  process.exit(1);
}
console.log("All main-class tests passed.");
