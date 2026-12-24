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
    for (let i = 0; i < 300; i++) {
      await page.waitForTimeout(2000);
      const u = new URL(page.url());
      if (
        !/(^|\.)zoom\.us$/.test(u.hostname) ||
        !/^\/(profile|myhome|meeting|recording|user|account|workspace|home|personal|web\/portal)(\/|$)/.test(
          u.pathname,
        )
      )
        continue;
      if (
        !(await page
          .locator("body")
          .innerText()
          .then((s) =>
            /My Account|My Profile|Profile|个人资料|個人資料|Meetings|Sign Out|登出|退出登录|会议|會議/.test(
              s,
            ),
          ))
      )
        continue;
      const cookies = (await page.context().cookies()).filter((c) =>
        /(^|\.)zoom\.us$/.test(c.domain),
      );
      if (!cookies.length) continue;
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
