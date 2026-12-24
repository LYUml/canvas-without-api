import { parseFragment } from "parse5";
import { origin, issue } from "./client.js";

export function linkedFiles(html, course) {
  const ids = new Set();
  function walk(n) {
    if (n.nodeName === "a") {
      const href = n.attrs.find((a) => a.name === "href")?.value;
      if (href && URL.canParse(href, origin)) {
        const url = new URL(href, origin);
        const m = url.pathname.match(
          /^\/(?:api\/v1\/)?(?:courses\/(\d+)\/)?files\/(\d+)(?:\/|$)/,
        );
        if (url.origin === origin && m && (!m[1] || m[1] === String(course)))
          ids.add(m[2]);
      }
    }
    for (const child of n.childNodes || []) walk(child);
  }
  walk(parseFragment(html || ""));
  return [...ids];
}
export async function discover(api, course, pages, byId, optional, warnings) {
  const route = "courses/" + course.id + "/";
  function add(id, source) {
    const key = String(id);
    if (!/^\d+$/.test(key)) return;
    const f = byId.get(key) || { id, display_name: key, module: source };
    f.sources ??= [];
    if (!f.sources.includes(source)) f.sources.push(source);
    byId.set(key, f);
  }
  for (const a of (await optional("assignments")) || []) {
    for (const id of linkedFiles(a.description, course.id))
      add(id, "Assignment " + a.name);
  }
  for (const n of (await optional(
    "discussion_topics?only_announcements=true",
  )) || []) {
    for (const id of linkedFiles(n.message, course.id))
      add(id, "Announcement " + n.title);
    for (const f of n.attachments || []) add(f.id, "Announcement " + n.title);
  }
  const slugs = new Set(pages);
  if (((await optional("tabs")) || []).some((t) => t.id === "pages")) {
    for (const p of (await optional("pages")) || [])
      if (p.url) slugs.add(p.url);
  }
  for (const slug of slugs) {
    try {
      const p = await api.detail(route + "pages/" + encodeURIComponent(slug));
      for (const id of linkedFiles(p.body, course.id))
        add(id, "Page " + p.title);
    } catch (e) {
      warnings.push([course.id, "page " + slug, issue(e)]);
    }
  }
}
