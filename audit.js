import fs from "node:fs";
import path from "node:path";
import { cached, subject } from "./scope.js";
import { catalog } from "./catalog.js";
import { read } from "./courses.js";
import { digest } from "./captions.js";
export function audit(root, selector) {
  return cached(root, selector).map((c) => {
    const names = fs
      .readdirSync(root)
      .filter((n) => n.startsWith("polyu_") && n.endsWith("_" + c.id));
    if (names.length > 1) throw Error("Ambiguous folder for " + c.code);
    const dirs = ["05_recording", "97_recording"].map((n) =>
      path.join(root, names[0] || "", n, "Transcripts"),
    );
    const dir =
      names.length &&
      dirs.find(
        (d) =>
          fs.existsSync(path.join(d, "manifest.json")) ||
          fs.existsSync(path.join(d, "scan.json")),
      );
    const course = subject(c);
    if (!dir) return { course, id: c.id, state: "no_local_manifest" };
    const data = read(path.join(dir, "manifest.json"), {});
    const { groups, unresolved, review } = catalog(dir);
    const bad = new Map(unresolved.map((x) => [x.id, x.status]));
    const issues = [];
    const counts = {};
    for (const x of Object.values(data)) {
      const reason = bad.get(x.id) ?? x.status;
      counts[reason] = (counts[reason] || 0) + 1;
      const flags = [];
      if (reason !== "saved") flags.push(reason);
      if (x.missingIndices > 0) flags.push("index_gaps");
      if (x.gap >= 180) flags.push("long_tail");
      if (x.lastAttempt) flags.push("retry_" + x.lastAttempt.status);
      if (x.platform === "Zoom" && !x.parent && x.file) {
        if (!x.clips || x.clips > 30) flags.push("clip_count_unverified");
        else
          for (let i = 2; i <= x.clips; i++)
            if (!data[digest(x.id + "#" + i)]) flags.push("missing_clip_" + i);
      }
      if (flags.length)
        issues.push({
          id: x.id.slice(0, 12),
          platform: x.platform,
          date: x.date,
          flags,
          duration: x.duration,
          last: x.last,
          gap: x.gap,
          missingIndices: x.missingIndices,
        });
    }
    return {
      course,
      id: c.id,
      scan: read(path.join(dir, "scan.json"), null),
      counts,
      unique: groups.length,
      duplicates: groups.reduce((s, g) => s + g.sources.length - 1, 0),
      crossPlatform: groups.filter(
        (g) => new Set(g.sources.map((x) => x.platform)).size > 1,
      ).length,
      review: review.length,
      issues,
    };
  });
}
