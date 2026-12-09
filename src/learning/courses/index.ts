// All courses offered in the Learn space, in the order of the course picker.
// To add a course: write a module next to this one (see ../types.ts) and list it here.
import type { Course } from "../types";
import { python } from "./python";
import { java } from "./java";
import { javascript } from "./javascript";
import { htmlcss } from "./htmlcss";
import { cpp } from "./cpp";

export const COURSES: Course[] = [python, java, javascript, htmlcss, cpp];

export function courseById(id: string | null | undefined): Course | undefined {
  return COURSES.find((c) => c.id === id);
}
