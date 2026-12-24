import { chromium, request } from "playwright";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { transform } from "./vault.js";
export function issue(e) {
  return e.message
    .split("\n")[0]
    .replace(/https?:\/\/\S+/g, "[URL]")
    .slice(0, 180);
}
function parseCanvas(text) {
  return JSON.parse(text.replace(/^while\(1\);/, ""));
}
export const origin = "https://canvas.polyu.edu.hk";
export const home = path.join(
  process.env.LOCALAPPDATA || os.homedir(),
  "CanvasWithoutApi",
);
export const session = path.join(home, "session.json");
export function save(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", {
    mode: 0o600,
    flag: "wx",
  });
  fs.renameSync(tmp, file);
}
export async function remember(ctx) {
  const { cookies } = await ctx.storageState();
  const state = {
    cookies: cookies.filter(
      (c) => c.domain.replace(/^\./, "") === new URL(origin).hostname,
    ),
    origins: [],
  };
  if (!state.cookies.length) throw Error("No Canvas session cookies");
  save(session, { state: transform(JSON.stringify(state)) });
}
export async function login(channel = "chrome") {
  if (channel && !["chrome", "msedge", "chromium"].includes(channel))
    throw Error("Use chrome, msedge or chromium");
  const browser = await chromium.launch({
    headless: false,
    channel,
  });
  try {
    const page = await browser.newPage();
    await page.goto(origin, { waitUntil: "commit" });
    console.log("Complete SSO in the new window (5 minutes).");
    for (let i = 0; i < 150; i++) {
      await page.waitForTimeout(2000);
      if (new URL(page.url()).origin !== origin) continue;
      const ctx = page.context();
      const r = await ctx.request.get(origin + "/api/v1/users/self/profile", {
        maxRedirects: 0,
      });
      const user = await r
        .text()
        .then(parseCanvas)
        .catch(() => null);
      await r.dispose();
      if (r.ok() && user?.id) {
        await remember(ctx);
        console.log("Session saved");
        return;
      }
    }
    throw Error("Login timed out");
  } finally {
    await browser.close();
  }
}
export async function connect() {
  if (!fs.existsSync(session)) throw Error("Run node cli.js login first");
  const { state } = JSON.parse(fs.readFileSync(session, "utf8"));
  return request.newContext({
    storageState: JSON.parse(transform(state, true)),
    timeout: 60000,
  });
}
export function client(ctx) {
  async function get(url, file = false) {
    if (new URL(url).origin !== origin) throw Error("Unexpected origin");
    for (let n = 0; n < 4; n++) {
      const r = await ctx.get(url, {
        maxRedirects: file ? 5 : 0,
        failOnStatusCode: false,
        maxRetries: 1,
      });
      const status = r.status();
      if (r.ok() && !/text\/html/i.test(r.headers()["content-type"] || ""))
        return r;
      await r.dispose();
      if (n === 3 || ![429, 502, 503, 504].includes(status))
        throw Error(
          status === 401 || status === 302
            ? "Session expired. Run login"
            : "Canvas response " + status,
        );
      await new Promise((done) => setTimeout(done, 1000 * 2 ** n));
    }
  }
  async function list(route) {
    let url =
      origin +
      "/api/v1/" +
      route +
      (route.includes("?") ? "&" : "?") +
      "per_page=100";
    const seen = new Set(),
      rows = [];
    while (url) {
      if (seen.has(url) || seen.size >= 500) throw Error("Pagination loop");
      seen.add(url);
      const r = await get(url);
      try {
        const data = parseCanvas(await r.text());
        if (!Array.isArray(data)) throw Error("Expected list");
        rows.push(...data);
        url = r.headers().link?.match(/<([^>]+)>;\s*rel="?next\b/)?.[1];
      } finally {
        await r.dispose();
      }
    }
    return rows;
  }
  return {
    list,
    async detail(route) {
      const r = await get(origin + "/api/v1/" + route);
      try {
        return parseCanvas(await r.text());
      } finally {
        await r.dispose();
      }
    },
    async download(course, id) {
      const r = await get(
        origin +
          "/courses/" +
          course +
          "/files/" +
          id +
          "/download?download_frd=1",
        true,
      );
      try {
        return await r.body();
      } finally {
        await r.dispose();
      }
    },
  };
}
