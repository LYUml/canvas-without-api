import { cached } from "./scope.js";
import fs from "node:fs";
import path from "node:path";
import { inspectFile } from "./courses.js";
import { home } from "./client.js";
import { read } from "./courses.js";

export function verify(root) {
  const courses = cached(root);
  const schedule = read(path.join(root, "schedule.json"), { events: [] });
  const totals = {
    courses: courses.length,
    sources: 0,
    uniqueFiles: 0,
    bytes: 0,
    errors: 0,
  };
  const seen = new Set();
  for (const c of courses) {
    const dirs = fs
      .readdirSync(root)
      .filter((name) => name.endsWith("_" + c.id));
    if (dirs.length !== 1) {
      console.error(c.code, "missing or ambiguous folder");
      totals.errors++;
      continue;
    }
    const dir = path.resolve(root, dirs[0]);
    const manifest = read(path.join(dir, "00_info", "sync-manifest.json"));
    if (!manifest) {
      console.error(c.code, "no manifest");
      totals.errors++;
      continue;
    }
    const files = Object.values(manifest.files);
    let errors = 0;
    for (const [id, f] of Object.entries(manifest.files)) {
      try {
        const file = path.resolve(dir, f.path);
        if (!file.startsWith(dir + path.sep)) throw Error("out of scope");
        const { bytes, digest, pdf } = inspectFile(file);
        if (!bytes || digest !== f.hash) throw Error("modified or incomplete");
        if (/\.pdf$/i.test(file) && !pdf) throw Error("invalid PDF header");
        if (!seen.has(file)) {
          seen.add(file);
          totals.bytes += bytes;
        }
      } catch (e) {
        errors++;
        console.error(c.code, id, e.message);
      }
    }
    const ids = new Set(
      (manifest.modules || [])
        .flatMap((m) => m.items)
        .filter((i) => i.type === "File")
        .map((i) => String(i.contentId)),
    );
    const missing = [...ids].filter((id) => !manifest.files[id]);
    const due = schedule.events.filter(
      (e) => e.courseId === c.id && e.due && !e.linked,
    ).length;
    console.log(c.code, {
      files: files.length,
      modules: ids.size,
      missing: missing.length,
      errors,
      due,
    });
    totals.errors += errors + missing.length;
    totals.sources += files.length;
  }
  totals.uniqueFiles = seen.size;
  return totals;
}
if (import.meta.main) {
  const result = verify(path.join(home, "data"));
  console.log(result);
  if (result.errors) process.exitCode = 2;
}
