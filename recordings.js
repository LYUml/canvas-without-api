import { cached } from "./scope.js";
import { buildCatalog } from "./catalog.js";
import { zoomList, zoomViewer } from "./zoom.js";
import { scanFolder, capturePanopto, viewerUrl } from "./panopto.js";
import { chromium } from "playwright";
import { connect, client, origin, home, save } from "./client.js";
import { courseFolder } from "./courses.js";
import { archive, digest } from "./captions.js";
import { existsSync } from "node:fs";
import path from "node:path";
import { parseFragment } from "parse5";
import { zoomState } from "./zoom-auth.js";

export function sources(html, c) {
  const items = [];
  function visit(n) {
    const attrs = Object.fromEntries(
      (n.attrs || []).map((a) => [a.name, a.value]),
    );
    const ref =
      n.nodeName === "iframe"
        ? attrs.src
        : n.nodeName === "a"
          ? attrs.href
          : null;
    if (ref && URL.canParse(ref, origin)) {
      const u = new URL(ref, origin);
      if (
        u.origin === origin &&
        u.pathname === "/courses/" + c.id + "/external_tools/retrieve" &&
        u.searchParams.has("resource_link_lookup_uuid")
      )
        items.push({
          platform: "Embed",
          url: u.href,
          title: attrs.title || "Embedded player",
        });
      if (
        u.origin === "https://polyu.ap.panopto.com" &&
        /^\/Panopto\/Pages\/(Embed|Viewer)\.aspx$/i.test(u.pathname) &&
        u.searchParams.has("id")
      )
        items.push({
          platform: "Panopto",
          url: u.href,
          title: attrs.title || "Panopto",
        });
      if (
        u.protocol === "https:" &&
        /(^|\.)zoom\.us$/.test(u.hostname) &&
        /^\/rec\/(share|play)\//.test(u.pathname)
      )
        items.push({ platform: "Zoom", url: u.href, title: "Zoom recording" });
    }
    for (const ch of n.childNodes || []) visit(ch);
  }
  visit(parseFragment(html || ""));
  const chunks = (html || "").split(/<a\s/i).slice(1);
  for (const item of items.filter((i) => i.platform === "Zoom")) {
    const chunk = chunks.find(
      (x) =>
        x.includes(item.url.replaceAll("&", "&amp;")) || x.includes(item.url),
    );
    const after = chunk
      ?.split(/<\/a>/i)[1]
      ?.replace(/<[^>]+>/g, " ")
      .replaceAll("&nbsp;", " ")
      .replaceAll("&amp;", "&");
    item.passcode = after?.match(
      /(?:passcode|password|密碼|密码)\s*[:：]\s*([^\s]{4,30})/i,
    )?.[1];
  }
  return items;
}
export function recordingId(item, data) {
  const old = digest(item.url);
  if (item.platform !== "Panopto") return old;
  const source = viewerUrl(item.url);
  if (!source) return old;
  const canonical = digest(source);
  return data[canonical]
    ? canonical
    : (Object.values(data).find(
        (x) => x.platform === "Panopto" && x.source === source,
      )?.id ?? (data[old] ? old : canonical));
}
async function pano(bc, item, info, store) {
  const page = await bc.newPage();
  let viewer;
  try {
    const ready = page
      .waitForEvent("framenavigated", {
        predicate: (f) => f.url().startsWith("https://polyu.ap.panopto.com/"),
        timeout: 16000,
      })
      .catch(() => null);
    await page.goto(item.url, { waitUntil: "domcontentloaded" });
    const frame = await ready;
    if (!frame) return store.record(info, [], "unresolved_embed");
    info.platform = "Panopto";
    if (item.platform === "Panopto") {
      await page.waitForLoadState("load", { timeout: 8000 }).catch(() => {});
      if (
        page.url().includes("/Auth/Login") ||
        (await page.locator("#providerDropdown").isVisible())
      )
        return store.record(info, [], "authentication_required");
    }
    if (viewerUrl(frame.url()) && /\/Viewer\.aspx/i.test(frame.url())) {
      info.source = viewerUrl(frame.url());
      return await capturePanopto(frame, info, store);
    }
    const link = frame
      .locator('[title="Watch in Panopto"],[aria-label="Watch in Panopto"]')
      .first();
    await link.waitFor({ state: "attached", timeout: 18000 });
    const opened = page
      .waitForEvent("popup", { timeout: 12000 })
      .catch(() => null);
    await frame.locator("body").hover();
    await link.evaluate((el) => el.click());
    viewer = await opened;
    if (!viewer) throw Error("no viewer");
    await viewer.waitForLoadState("domcontentloaded");
    const source = viewerUrl(viewer.url());
    if (!source) throw Error("Unrecognized player");
    info.source = source;
    await capturePanopto(viewer, info, store);
  } finally {
    await viewer?.close().catch(() => {});
    await page.close().catch(() => {});
  }
}
export async function runRecordings(
  filter,
  mode = "all",
  interactive = false,
  recheck = process.env.CANVAS_RECHECK === "1",
) {
  const root = path.join(home, "data");
  if (!["all", "folder", "links", "panopto", "zoom"].includes(mode))
    throw Error("Invalid recording mode");
  const courses = cached(root, filter);
  const ctx = await connect(),
    api = client(ctx);
  const browser = await chromium.launch({
    channel: "chrome",
    headless: !interactive,
    args: ["--mute-audio"],
  });
  try {
    const state = await ctx.storageState();
    state.cookies.push(...zoomState().cookies);
    const bc = await browser.newContext({ storageState: state });
    bc.setDefaultTimeout(12000);

    for (const c of courses) {
      const dir = courseFolder(c, root);
      const recordingDir =
        ["05_recording", "97_recording"].find((x) =>
          existsSync(path.join(dir, x)),
        ) || "05_recording";
      const target = path.join(dir, recordingDir, "Transcripts");
      const store = archive(target, { recheck });
      const scan = {
        mode,
        stats: store.stats,
        started: new Date().toISOString(),
        errors: [],
        completed: false,
      };
      const log = () => save(path.join(target, "scan.json"), scan);
      log();
      function failed(stage) {
        scan.errors.push(stage);
        process.exitCode = 2;
        log();
        return [];
      }
      const list = (part) =>
        api.list(route + part).catch(() => failed(part.split("?")[0]));
      const finish = () => {
        scan.completed = true;
        scan.finished = new Date().toISOString();
        console.log(c.code, "incremental", store.stats);
        if (
          Object.values(store.data).some(
            (x) =>
              (x.status !== "saved" || x.lastAttempt) &&
              (["all", "links"].includes(mode) ||
                x.platform.toLowerCase() === mode ||
                (["folder", "panopto"].includes(mode) &&
                  ["Panopto", "Embed"].includes(x.platform))),
          )
        )
          process.exitCode = 2;
        log();
      };
      const route = "courses/" + c.id + "/";
      const queue = new Map();
      const tabs = await list("tabs");
      const tab = tabs.find((t) => t.label === "Panopto Video");
      if (tab && !["zoom", "links"].includes(mode)) {
        try {
          await scanFolder(bc, tab, c, store);
        } catch (e) {
          failed("Panopto folder");
          console.log(
            c.code,
            e.name,
            e.message.split("\n")[0].split("https")[0].slice(0, 60),
          );
        }
      }
      if (mode === "folder") {
        if (!tab) failed("Panopto tab");
        finish();
        continue;
      }
      const zoom = tabs.find((t) => t.label === "Zoom");
      const authenticated = state.cookies.some((c) =>
        /(^|\.)zoom\.us$/.test(c.domain),
      );
      if (zoom && mode !== "panopto" && mode !== "links") {
        try {
          await zoomList(bc, zoom, c, store, authenticated);
        } catch (e) {
          failed("Zoom folder");
          console.log(
            c.code,
            "Zoom folder unavailable",
            e.name,
            e.message.split(":")[0].slice(0, 22),
          );
        }
      }
      const pages = new Set();
      if (tabs.some((t) => t.id === "pages"))
        for (const p of await list("pages")) pages.add(p.url);
      const modules = await list("modules?include[]=items");
      for (const m of modules) {
        const children =
          m.items?.length === m.items_count
            ? m.items
            : await list("modules/" + m.id + "/items");
        for (const i of children) {
          if (i.page_url) pages.add(i.page_url);
          if (
            i.type === "ExternalUrl" &&
            i.external_url &&
            URL.canParse(i.external_url)
          ) {
            const safe = new URL(i.external_url).href
              .replaceAll("&", "&amp;")
              .replaceAll('"', "&quot;");
            for (const item of sources('<a href="' + safe + '"></a>', c)) {
              const id = recordingId(item, store.data);
              queue.set(id, {
                item,
                info: {
                  id,
                  course: c.code,
                  platform: item.platform,
                  title: i.title,
                  source: origin + "/" + route + "modules/items/" + i.id,
                },
              });
            }
          }
        }
      }
      for (const routeName of [
        "assignments",
        "discussion_topics?only_announcements=true",
      ]) {
        for (const x of await list(routeName)) {
          for (const item of sources(x.description || x.message, c)) {
            const id = recordingId(item, store.data);
            if (!queue.has(id) || item.passcode)
              queue.set(id, {
                item,
                info: {
                  id,
                  course: c.code,
                  platform: item.platform,
                  title: x.name || x.title,
                  source:
                    origin + "/" + route + routeName.split("?")[0] + "/" + x.id,
                },
              });
          }
        }
      }
      for (const slug of pages) {
        const p = await api
          .detail(route + "pages/" + encodeURIComponent(slug))
          .catch(() => {
            failed("page detail");
            return null;
          });
        if (!p) continue;
        for (const item of sources(p.body, c)) {
          const id = recordingId(item, store.data);
          if (!queue.has(id) || item.passcode)
            queue.set(id, {
              item,
              info: {
                id,
                course: c.code,
                platform: item.platform,
                title: item.platform === "Zoom" ? p.title : item.title,
                source:
                  origin + "/" + route + "pages/" + encodeURIComponent(slug),
              },
            });
        }
      }
      if (interactive) {
        const first = Array.from(queue.values()).find(
          (x) => x.item.platform === "Panopto" && !store.valid(x.info.id),
        );
        if (first) {
          const page = await bc.newPage();
          await page.goto(first.item.url, { waitUntil: "domcontentloaded" });
          const provider = page.locator("#providerDropdown");
          if (
            await provider.waitFor({ timeout: 7000 }).then(
              () => true,
              () => false,
            )
          ) {
            await provider.selectOption({ label: "Canvas" });
            await page.getByText("Sign in", { exact: true }).click();
            await page.waitForURL(
              (u) =>
                u.origin === "https://polyu.ap.panopto.com" &&
                /\/(Embed|Viewer)\.aspx$/i.test(u.pathname),
              { timeout: 900000 },
            );
          }
          await page.close();
        }
      }
      console.log(c.code, "published links", queue.size);
      const items = queue.values();
      async function worker() {
        for (const { item, info } of items) {
          if (
            (mode === "zoom" && item.platform !== "Zoom") ||
            (mode === "panopto" && item.platform === "Zoom")
          )
            continue;
          if (store.valid(info.id)) continue;
          if (item.platform === "Zoom") {
            const q = await bc.newPage();
            try {
              await q.goto(item.url, { waitUntil: "domcontentloaded" });
              await zoomViewer(q, info, store, item.passcode);
            } catch {
              store.record(info, [], "player_unavailable");
            } finally {
              await q.close();
            }
            continue;
          }

          try {
            await pano(bc, item, info, store);
          } catch (e) {
            store.record(info, [], "player_unavailable");
          }
          console.log(
            c.code,
            info.platform,
            store.data[info.id]?.status,
            store.data[info.id]?.count || 0,
          );
        }
      }
      await Promise.all([worker(), worker()]);
      const summary = {};
      for (const x of Object.values(store.data)) {
        const key = x.platform + " " + x.status;
        summary[key] = (summary[key] || 0) + 1;
      }
      finish();
      console.log(c.code, summary);
    }
  } finally {
    await browser.close();
    await ctx.dispose();
    buildCatalog(root);
  }
}
if (import.meta.main)
  runRecordings(process.argv[2], process.argv[3]).catch((e) => {
    console.error(e.name, "Recording sync incomplete");
    process.exitCode = 1;
  });
