import path from "node:path";
import { read } from "./courses.js";

export function subject(c) {
  if (!/^\d+$/.test(c.id)) return null;
  const code = String(c.code ?? "").trim();
  const source = /^\d*$/.test(code) ? String(c.name ?? "").trim() : code;
  if (/^BE3_LAB(?:_\d{5}(?:_[A-Z0-9]+)?)?$/i.test(source)) return "BE3_LAB";
  const match = /^([A-Z]{2,6})[ -]?(\d{4}[A-Z]?)(?=$|[_\s(-])/i.exec(source);
  if (!match || /^(ITS|HLS)$/i.test(match[1])) return null;
  return (match[1] + match[2]).toUpperCase();
}

export function select(courses, selector) {
  const key = selector?.trim().toUpperCase();
  const matches = courses.filter((c) => {
    const code = subject(c);
    return (
      code &&
      (selector === undefined ||
        key === code ||
        key === String(c.id) ||
        (key ===
          String(c.code ?? "")
            .trim()
            .toUpperCase() &&
          !!key &&
          !/^\d+$/.test(key)))
    );
  });
  if (!matches.length)
    throw Error(
      "No eligible course matched. Check node cli.js list or run sync to populate the cache.",
    );
  if (selector !== undefined && matches.length > 1)
    throw Error(
      "Ambiguous course, specify Canvas ID: " +
        matches.map((c) => c.id).join(", "),
    );
  return matches;
}
export function cached(root, selector) {
  return select(read(path.join(root, "courses.json"), []), selector);
}
export function inScope(courses) {
  const ids = new Set(courses.map((c) => String(c.id)));
  return (id) => ids.has(String(id));
}
