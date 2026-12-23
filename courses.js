import { issue } from "./client.js";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { save, origin } from "./client.js";
export const read = (file, fallback) =>
  fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : fallback;
const hash = (data) => createHash("sha256").update(data).digest("hex");
const safe = (s) =>
  String(s)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
    .slice(-100)
    .replace(/[ .]+$/, "") || "file";
const groups = [
  ["04_project", /project|mini.?design/i],
  ["03_ass", /assignment|coursework|homework|作业/i],
  ["98_midterm", /mid.?term/i],
  ["00_info", /syllabus|outline|schedule|assessment plan/i],
  ["99_final", /past paper|revision|mock exam/i],
  ["02_tut", /tutorial|exercise|tutorials|习题/i],
  ["05_lab", /\blab|experiment|实验/i],
  ["01_lec", /lecture|week|slides|课件/i],
  ["06_reading", /.*/],
];
export function classify(name, module) {
  return (groups.slice(0, -1).find(([, re]) => re.test(name)) ||
    groups.find(([, re]) => re.test(module)) ||
    groups.at(-1))[0];
}
export function courseFolder(course, root) {
  const dir = path.join(
    root,
    "polyu_" + safe(course.code).toLowerCase() + "_" + course.id,
  );
  fs.mkdirSync(path.join(dir, "00_info"), { recursive: true });
  save(path.join(dir, "00_info", "course.json"), {
    ...course,
    url: origin + "/courses/" + course.id,
  });
  return dir;
}
export async function materials(api, course, root, warnings) {
  const dir = courseFolder(course, root);
  const index = path.join(dir, "00_info", "sync-manifest.json");
  const prior = read(index, { files: {} });
  const route = "courses/" + course.id + "/";
  const modules = [];
  const byId = new Map();
  async function optional(endpoint) {
    try {
      return await api.list(route + endpoint);
    } catch (e) {
      warnings.push([course.id, endpoint, issue(e)]);
      return null;
    }
  }
  const files = await optional("files");
  for (const f of files || []) byId.set(String(f.id), f);
  const sections = await optional("modules?include[]=items");
  if (!files && !sections) return;
  for (const m of sections || []) {
    const items =
      m.items && m.items.length === m.items_count
        ? m.items
        : await optional("modules/" + m.id + "/items");
    modules.push({
      id: m.id,
      name: m.name,
      items: (items || []).map((i) => ({
        id: i.id,
        type: i.type,
        title: i.title,
        contentId: i.content_id,
      })),
    });
    for (const item of items || [])
      if (item.type === "File" && item.content_id) {
        const key = String(item.content_id);
        const f = byId.get(key) || {
          id: item.content_id,
          display_name: item.title,
          updated_at: null,
        };
        f.module = m.name;
        byId.set(key, f);
      }
  }
  const state = {
    course,
    modules: sections ? modules : prior.modules,
    checkedAt: new Date().toISOString(),
    files: prior.files,
  };
  const stats = { added: 0, updated: 0, unchanged: 0, modified: 0 };
  for (const [id, item] of Object.entries(state.files))
    if (!byId.has(id) && files) item.missing = true;
  for (const [id, f] of byId) {
    if (!/^\d+$/.test(id)) continue;
    const old = state.files[id];
    const name = f.display_name || f.filename || id;
    const version = f.modified_at || f.updated_at;
    const metadata = {
      name,
      version,
      size: f.size,
      module: f.module,
      url: origin + "/" + route + "files/" + id,
    };
    try {
      const previous = old && path.resolve(dir, old.path);
      if (previous && !previous.startsWith(dir + path.sep))
        throw Error("Invalid manifest path");
      const local =
        previous && fs.existsSync(previous)
          ? hash(fs.readFileSync(previous))
          : null;
      if (local && local !== old.hash) stats.modified++;
      if (local && version && old.version === version && old.size === f.size) {
        state.files[id] = { ...old, ...metadata, missing: false };
        stats.unchanged++;
        continue;
      }
      const data = await api.download(course.id, id);
      if (!data.length) throw Error("Empty download");
      if (f.size != null && data.length !== f.size)
        throw Error("Size mismatch");
      const digest = hash(data);
      metadata.bytes = data.length;
      metadata.retrievedAt = new Date().toISOString();
      const dup = Object.values(state.files).find(
        (x) =>
          x.hash === digest &&
          fs.existsSync(path.join(dir, x.path)) &&
          hash(fs.readFileSync(path.join(dir, x.path))) === digest,
      );
      if (dup) {
        state.files[id] = { ...metadata, path: dup.path, hash: digest };
        stats[!old ? "added" : old.hash === digest ? "unchanged" : "updated"]++;
        continue;
      }
      let target = path.join(
        classify(name, f.module || ""),
        id + "-" + digest.slice(0, 10) + "-" + safe(name),
      );
      let n = 0;
      while (
        fs.existsSync(path.join(dir, target)) &&
        hash(fs.readFileSync(path.join(dir, target))) !== digest
      ) {
        target = path.join(
          classify(name, f.module || ""),
          id + "-" + digest.slice(0, 10) + "-" + ++n + "-" + safe(name),
        );
      }
      fs.mkdirSync(path.dirname(path.join(dir, target)), { recursive: true });
      if (!fs.existsSync(path.join(dir, target)))
        fs.writeFileSync(path.join(dir, target), data, { flag: "wx" });
      state.files[id] = { ...metadata, path: target, hash: digest };
      stats[!old ? "added" : old.hash === digest ? "unchanged" : "updated"]++;
    } catch (e) {
      warnings.push([course.id, id, issue(e)]);
    }
  }
  state.warnings = warnings.filter(([id]) => id === course.id);
  save(index, state);
  const lines = ["# " + course.code, "", "Canvas · " + state.checkedAt, ""];
  for (const item of Object.values(state.files).sort((a, b) =>
    a.path.localeCompare(b.path),
  )) {
    const link = item.path.split(path.sep).map(encodeURIComponent).join("/");
    lines.push(
      "- [" +
        safe(item.name).replace(/[\[\]]/g, "") +
        "](../" +
        link +
        ") · [Canvas](" +
        item.url +
        ")" +
        (item.missing ? " · missing from listing" : ""),
    );
  }
  fs.writeFileSync(
    path.join(dir, "00_info", "FILE_INDEX.md"),
    lines.join("\n") + "\n",
  );
  return stats;
}
