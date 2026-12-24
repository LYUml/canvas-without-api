import { cached } from "./scope.js";
import { catalog } from "./catalog.js";
import path from "node:path";
import fs from "node:fs";
import { home } from "./client.js";
import { read } from "./courses.js";
import { digest } from "./captions.js";
export function search(root, term, course) {
  const hits = [],
    coverage = [];
  for (const c of cached(root, course)) {
    const names = fs
      .readdirSync(root)
      .filter((n) => n.startsWith("polyu_") && n.endsWith("_" + c.id));
    if (names.length > 1) throw Error("Ambiguous folder for " + c.code);
    if (!names.length) continue;
    const [name] = names;
    const rec =
      ["05_recording", "97_recording"].find((x) =>
        fs.existsSync(path.join(root, name, x, "Transcripts")),
      ) || "05_recording";
    const dir = path.join(root, name, rec, "Transcripts");
    const items = Object.values(read(path.join(dir, "manifest.json"), {}));
    const unique = term
      ? new Set(catalog(dir).groups.map((g) => g.primary.id))
      : null;
    for (const x of items) {
      const event = {
        course: x.course,
        title: x.title,
        platform: x.platform,
        status: x.status,
        segments: 0,
      };
      coverage.push(event);
      if (!x.file || !x.raw) continue;
      for (const [name, expected] of [
        [x.file, x.hash],
        [x.raw, x.rawHash],
      ]) {
        if (
          path.basename(name) !== name ||
          !fs.existsSync(path.join(dir, name)) ||
          digest(fs.readFileSync(path.join(dir, name))) !== expected
        )
          event.status = "modified_or_missing";
      }
      if (event.status === "modified_or_missing") continue;
      const rows = read(path.join(dir, x.raw));
      event.segments = rows.length;
      if (!term || !unique.has(x.id)) continue;
      rows.forEach((r, i) => {
        if (r.text.toLowerCase().includes(term.toLowerCase()))
          hits.push({
            course: x.course,
            title: x.title,
            time: r.time,
            context: rows
              .slice(Math.max(0, i - 1), i + 2)
              .map((v) => v.text)
              .join(" "),
            source: x.source,
            file: path.join(dir, x.file),
            status: event.status,
          });
      });
    }
  }
  return { coverage, hits };
}
if (import.meta.main) {
  const [term, course] = process.argv.slice(2);
  const { coverage, hits } = search(path.join(home, "data"), term, course);
  const counts = {};
  for (const x of coverage) {
    const k = x.course + " " + x.platform + " " + x.status;
    counts[k] = (counts[k] || 0) + 1;
  }
  console.log(
    counts,
    coverage.reduce((n, x) => n + x.segments, 0),
    "segments",
  );
  if (term)
    console.log(
      JSON.stringify(hits.slice(0, 20), null, 2),
      hits.length,
      "matches",
    );
  if (coverage.some((x) => x.status === "modified_or_missing"))
    process.exitCode = 2;
}
