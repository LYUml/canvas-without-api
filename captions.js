import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { save } from "./client.js";
import { read } from "./courses.js";
export const digest = (s) => createHash("sha256").update(s).digest("hex");
export const seconds = (t) =>
  t.split(":").reduce((v, n) => 60 * v + Number(n), 0);
export function parseRows(rows, timeFirst = false) {
  const out = [],
    seen = new Set();
  for (const raw of rows) {
    const parts = raw.trim().split(/\s*\n\s*/);
    const time = timeFirst ? parts.shift() : parts.pop();
    if (!/^(?:\d+:)?\d{1,2}:\d{2}$/.test(time) || !parts.join("").trim())
      continue;
    const text = parts.join(" ");
    const key = time + " " + text;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ time, text });
    }
  }
  return out;
}
export function intact(dir, x) {
  return (
    !!x &&
    [x.file, x.raw].every(
      (name, i) =>
        typeof name === "string" &&
        name &&
        path.basename(name) === name &&
        fs.existsSync(path.join(dir, name)) &&
        digest(fs.readFileSync(path.join(dir, name))) ===
          [x.hash, x.rawHash][i],
    )
  );
}
export function archive(
  dir,
  { recheck = process.env.CANVAS_RECHECK === "1" } = {},
) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "manifest.json");
  const data = read(file, {});
  const attempted = new Set();
  const skipped = new Set();
  const stats = {
    checked: 0,
    skipped: 0,
    newFiles: 0,
    unchanged: 0,
    updated: 0,
    retained: 0,
    failed: 0,
  };
  function flush() {
    save(file, data);
    fs.writeFileSync(
      path.join(dir, "INDEX.txt"),
      Object.values(data)
        .map((x) =>
          [x.status, x.title, x.file || "-", x.count || 0, x.last || "-"].join(
            "\t",
          ),
        )
        .join("\n") + "\n",
    );
  }
  function valid(id) {
    if (recheck && !attempted.has(id)) return false;
    const x = data[id];
    if (
      x?.platform === "Zoom" &&
      !x.parent &&
      (!Number.isInteger(x.clips) ||
        x.clips < 1 ||
        x.clips > 30 ||
        Array.from({ length: x.clips - 1 }, (_, i) =>
          digest(id + "#" + (i + 2)),
        ).some(
          (key) =>
            data[key]?.status !== "saved" ||
            data[key].lastAttempt ||
            !intact(dir, data[key]),
        ))
    )
      return false;
    const ok = x?.status === "saved" && !x.lastAttempt && intact(dir, x);
    if (ok && !attempted.has(id)) {
      skipped.add(id);
      stats.skipped = skipped.size;
    }
    return ok;
  }
  function record(info, rows = [], status = "unavailable") {
    const id = info.id;
    attempted.add(id);
    stats.checked++;
    const prior = data[id];
    const usable = intact(dir, prior);
    const preserve = (reason) => {
      stats.retained++;
      prior.lastAttempt = {
        status: reason,
        checked: new Date().toISOString(),
        count: rows.length,
      };
      flush();
    };
    if (!rows.length) {
      if (usable) return preserve(status);
      stats.failed++;
      data[id] = {
        ...data[id],
        ...info,
        status,
        checked: new Date().toISOString(),
      };
      flush();
      return;
    }
    const first = rows[0].time,
      last = rows.at(-1).time;
    const ordered = rows.every(
      (x, i) => !i || seconds(x.time) >= seconds(rows[i - 1].time),
    );
    const gap = info.duration ? seconds(info.duration) - seconds(last) : null;
    status =
      ordered &&
      rows.length > 1 &&
      (gap === null || (gap >= -5 && gap < 180)) &&
      !info.partial
        ? "saved"
        : "partial";
    if (
      usable &&
      status === "partial" &&
      (prior.status === "saved" ||
        (prior.status === "partial" &&
          ((prior.virtual &&
            info.virtual &&
            prior.missingIndices < info.missingIndices &&
            seconds(last) <= seconds(prior.last)) ||
            (rows.length < prior.count &&
              seconds(last) <= seconds(prior.last)) ||
            (!ordered && prior.ordered))))
    )
      return preserve("partial");
    const raw = JSON.stringify(rows, null, 2) + "\n";
    const stamp = new Date().toISOString();
    const text =
      [
        info.course,
        info.title,
        info.platform + " · uncorrected captions",
        info.source,
        info.date || "",
        stamp,
        "",
        ...rows.map((x) => "[" + x.time + "] " + x.text),
      ].join("\n") + "\n";
    const stem =
      "Recording_" +
      (info.date || "").replace(/[^0-9_-]/g, "") +
      "_" +
      id.slice(0, 10) +
      "_" +
      digest(raw).slice(0, 8);
    let base = stem,
      i = 1;
    while (
      [".txt", ".json"].some((ext) => fs.existsSync(path.join(dir, base + ext)))
    )
      base = stem + "_" + ++i;
    if (usable && prior.rawHash === digest(raw)) {
      for (const key of ["missingIndices", "virtual", "partial", "duration"])
        delete prior[key];
      stats.unchanged++;
      delete prior.lastAttempt;
      Object.assign(prior, info, { checked: stamp, status, gap, ordered });
      flush();
      return;
    }
    fs.writeFileSync(path.join(dir, base + ".txt"), text, { flag: "wx" });
    fs.writeFileSync(path.join(dir, base + ".json"), raw, { flag: "wx" });
    if (prior?.file) stats.updated++;
    else stats.newFiles++;
    data[id] = {
      ...(prior?.clips ? { clips: prior.clips } : {}),
      ...info,
      status,
      count: rows.length,
      first,
      last,
      gap,
      ordered,
      file: base + ".txt",
      raw: base + ".json",
      hash: digest(text),
      rawHash: digest(raw),
      checked: stamp,
    };
    flush();
  }

  function annotate(id, fields) {
    Object.assign(data[id], fields);
    flush();
  }
  return { valid, record, data, annotate, stats };
}
