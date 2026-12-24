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
export function archive(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "manifest.json");
  const data = read(file, {});
  for (const [key, x] of Object.entries(data))
    if (
      x.status === "player_unavailable" &&
      !x.file &&
      x.platform === "Panopto" &&
      Object.values(data).some(
        (y) =>
          y.title === x.title &&
          y.platform === x.platform &&
          y.status === "saved",
      )
    )
      delete data[key];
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
    const x = data[id];
    if (
      x?.platform === "Zoom" &&
      !x.parent &&
      (!x.clips ||
        x.clips > 30 ||
        Array.from({ length: x.clips - 1 }, (_, i) =>
          digest(id + "#" + (i + 2)),
        ).some((key) => !valid(key)))
    )
      return false;
    return !!(
      x?.status === "saved" &&
      [x.file, x.raw].every(
        (name, i) =>
          name &&
          path.basename(name) === name &&
          fs.existsSync(path.join(dir, name)) &&
          digest(fs.readFileSync(path.join(dir, name))) ===
            [x.hash, x.rawHash][i],
      )
    );
  }
  function record(info, rows = [], status = "unavailable") {
    const id = info.id;
    if (!rows.length) {
      data[id] = {
        ...data[id],
        ...info,
        status,
        checked: new Date().toISOString(),
      };
      flush();
      return;
    }
    const prior = data[id];
    if (
      info.virtual &&
      prior?.virtual &&
      prior.missingIndices < info.missingIndices &&
      prior.file &&
      fs.existsSync(path.join(dir, prior.file)) &&
      fs.existsSync(path.join(dir, prior.raw))
    )
      return;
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
    if (
      data[id]?.rawHash === digest(raw) &&
      data[id].file &&
      fs.existsSync(path.join(dir, data[id].file)) &&
      digest(fs.readFileSync(path.join(dir, data[id].file))) ===
        data[id].hash &&
      fs.existsSync(path.join(dir, data[id].raw)) &&
      digest(fs.readFileSync(path.join(dir, data[id].raw))) === digest(raw)
    ) {
      Object.assign(data[id], info, { checked: stamp, status });
      flush();
      return;
    }
    fs.writeFileSync(path.join(dir, base + ".txt"), text, { flag: "wx" });
    fs.writeFileSync(path.join(dir, base + ".json"), raw, { flag: "wx" });
    data[id] = {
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
  if (Object.keys(data).length) flush();
  function annotate(id, fields) {
    Object.assign(data[id], fields);
    flush();
  }
  return { valid, record, data, annotate };
}
