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
  ["01_Assignment_Brief", /assignment|coursework|project brief|作业/i],
  ["00_Course_Info", /syllabus|outline|schedule|assessment plan/i],
  ["05_Revision", /past paper|revision|mock exam/i],
  ["03_Tutorials", /tutorial|exercise|tutorials|习题/i],
  ["04_Labs", /\blab|experiment|实验/i],
  ["02_Lectures", /lecture|week|slides|课件/i],
  ["06_References", /.*/],
];
export function classify(name, module) {
  return (groups.slice(0, -1).find(([, re]) => re.test(name)) ||
    groups.find(([, re]) => re.test(module)) ||
    groups.at(-1))[0];
}
export async function materials(api, course, root, warnings) {
  const dir = path.join(
    root,
    "polyu_" + safe(course.code).toLowerCase() + "_" + course.id,
  );
  const index = path.join(dir, ".canvas", "files.json");
  const prior = read(index, { files: {} });
  const route = "courses/" + course.id + "/";
  const modules = [];
  const byId = new Map();
  async function optional(endpoint) {
    try {
      return await api.list(route + endpoint);
    } catch (e) {
      warnings.push([course.id, endpoint, e.message]);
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
  for (const [group] of groups)
    fs.mkdirSync(path.join(dir, group), { recursive: true });
  const state = { course, modules, files: prior.files };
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
      if (f.size != null && data.length !== f.size)
        throw Error("Size mismatch");
      const digest = hash(data);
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
      if (!fs.existsSync(path.join(dir, target)))
        fs.writeFileSync(path.join(dir, target), data, { flag: "wx" });
      state.files[id] = { ...metadata, path: target, hash: digest };
      stats[!old ? "added" : old.hash === digest ? "unchanged" : "updated"]++;
    } catch (e) {
      warnings.push([course.id, id, e.message]);
    }
  }
  save(index, state);
  return stats;
}
