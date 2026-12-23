import { chromium, request } from "playwright";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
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
  save(session, {
    cookies: cookies.filter(
      (c) => c.domain.replace(/^\./, "") === new URL(origin).hostname,
    ),
    origins: [],
  });
}
export async function login() {
  const browser = await chromium.launch({
    headless: false,
    channel: process.platform === "win32" ? "msedge" : undefined,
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
      const user = await r.json().catch(() => null);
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
  return request.newContext({ storageState: session, timeout: 60000 });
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
        const data = JSON.parse((await r.text()).replace(/^while\(1\);/, ""));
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
