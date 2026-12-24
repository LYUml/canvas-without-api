import { chromium } from "playwright";
import path from "node:path";
import fs from "node:fs";
import { home, save } from "./client.js";
import { transform } from "./vault.js";
const file = path.join(home, "zoom-session.json");
export function zoomState() {
  return fs.existsSync(file)
    ? JSON.parse(
        transform(JSON.parse(fs.readFileSync(file, "utf8")).state, true),
      )
    : { cookies: [] };
}
export async function zoomLogin() {
  const browser = await chromium.launch({ channel: "chrome", headless: false });
  try {
    const page = await browser.newPage();
    await page.goto("https://polyu.zoom.us/signin", { waitUntil: "commit" });
    const ctx = page.context();
    for (let i = 0; i < 600 && ctx.pages().length; i++) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const zoomPages = ctx
        .pages()
        .filter((p) => /^https:\/\/([\w-]+\.)*zoom\.us\//.test(p.url()));
      if (!zoomPages.length) continue;
      let cookies = (await ctx.cookies()).filter((c) =>
        /(^|\.)zoom\.us$/.test(c.domain),
      );
      if (!cookies.length) continue;
      let confirmed = false;
      for (const p of zoomPages) {
        const body = await p
          .locator("body")
          .innerText({ timeout: 1200 })
          .catch(() => "");
        if (
          /Sign Out|Log Out|退出登录|退出登入|登出|My Profile|我的个人资料|我的個人資料/i.test(
            body,
          ) &&
          !/Enter email|Sign in with SSO/i.test(body)
        )
          confirmed = true;
      }
      if (!confirmed && i % 4 === 0) {
        const r = await ctx.request
          .get("https://zoom.us/profile", { timeout: 8000, maxRedirects: 5 })
          .catch(() => null);
        if (r) {
          const u = new URL(r.url());
          confirmed =
            r.ok() &&
            /(^|\.)zoom\.us$/.test(u.hostname) &&
            /^\/(profile|myhome|web\/portal\/profile)\/?$/.test(u.pathname) &&
            !/\/signin\b/.test(u.search);
          await r.dispose();
        }
      }
      if (!confirmed) continue;

      cookies = (await ctx.cookies()).filter((c) =>
        /(^|\.)zoom\.us$/.test(c.domain),
      );
      save(file, {
        state: transform(JSON.stringify({ cookies, origins: [] })),
      });
      console.log("Zoom session saved");
      return;
    }
    throw Error("Zoom sign-in timed out");
  } finally {
    await browser.close();
  }
}
if (import.meta.main) {
  if (process.argv[2] === "logout") fs.rmSync(file, { force: true });
  else
    await zoomLogin().catch(() => {
      console.error("Zoom sign-in not completed");
      process.exitCode = 1;
    });
}
