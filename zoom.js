import { digest, parseRows } from "./captions.js";
import { origin } from "./client.js";

export async function zoomViewer(q, info, store, passcode) {
  try {
    await q.waitForLoadState("domcontentloaded");
    const gate = q
      .locator(
        'input[type="password"]:visible, input[placeholder*="passcode" i]:visible',
      )
      .first();
    const panel = q
      .locator(
        '.transcript-list, .transcript-item, [class*="transcript-list"], [class*="transcript-item"]',
      )
      .first();
    await Promise.race([
      gate.waitFor(),
      panel.waitFor(),
      q.waitForURL(/\/signin\b/),
      q
        .getByText(/Audio Transcript|音频转录|音訊轉錄/)
        .first()
        .waitFor(),
    ]).catch(() => {});
    if (/\/signin\b/.test(q.url()))
      return store.record(info, [], "authentication_required");
    if (await gate.isVisible()) {
      if (!passcode || !/^https:\/\/[\w.-]+\.zoom\.us\/rec\//.test(q.url()))
        return store.record(info, [], "passcode_required");
      await gate.fill(passcode);
      await gate.press("Enter");
    }
    const button = q
      .getByText(/^(Audio Transcript|音频转录|音訊轉錄|音频文字记录)$/i)
      .first();
    if (await button.isVisible()) await button.click();
    await panel.waitFor({ timeout: 10000 });
    const parts = q.locator(
      '.transcript-item:visible, [class*="transcript-item-container"]:visible, .transcript-list li:visible',
    );
    const rows = [];
    const seen = new Set();
    let complete = false;
    for (let i = 0; i < 500; i++) {
      const batch = await parts.allInnerTexts();
      for (const line of batch) {
        const time = line.match(/\b(?:\d+:)?\d{1,2}:\d{2}\b/);
        if (!time) continue;
        const text = line.replace(time[0], "").trim();
        if (!text || seen.has(line)) continue;
        seen.add(line);
        rows.push(time[0] + "\n" + text);
      }
      const moved = await panel.evaluate((n) => {
        while (n && n.scrollHeight <= n.clientHeight + 1) n = n.parentElement;
        if (!n || n === document.body || n === document.documentElement)
          return false;
        const old = n.scrollTop;
        n.scrollTop += Math.max(1, n.clientHeight * 0.8);
        return n.scrollTop > old;
      });
      if (!moved) {
        complete = true;
        break;
      }
      await q.waitForTimeout(150);
    }
    const duration = await q
      .locator("video,audio")
      .evaluateAll((ns) =>
        Math.max(
          0,
          ...ns.map((n) => (Number.isFinite(n.duration) ? n.duration : 0)),
        ),
      );
    info.duration = duration ? String(Math.floor(duration)) : null;
    info.partial = !complete || !duration;
    store.record(info, parseRows(rows, true), "no_captions");
  } catch {
    store.record(
      info,
      [],
      /\/signin\b/.test(q.url())
        ? "authentication_required"
        : "player_unavailable",
    );
  }
}

export async function zoomList(bc, tab, c, store, authenticated) {
  const page = await bc.newPage();
  const source = new URL(tab.html_url, origin).href;
  try {
    const ready = page
      .waitForEvent("framenavigated", {
        predicate: (f) => f.url().startsWith("https://applications.zoom.us/"),
        timeout: 20000,
      })
      .catch(() => null);
    await page.goto(source, { waitUntil: "domcontentloaded" });
    const z = await ready;
    if (!z) throw Error("zoom not loaded");
    await z
      .getByText(/云录制文件|Cloud Recordings|雲端錄製/)
      .first()
      .click({ timeout: 16000 });
    const table = z
      .locator("table")
      .filter({ hasText: /\bID\b/ })
      .last();
    await table.waitFor();
    await page.waitForTimeout(1800);
    let count = 0;
    for (let i = 0; i < 100; i++) {
      const rows = table.locator("tbody tr:visible");
      const titles = await rows.allInnerTexts();
      for (const [n, label] of titles.entries()) {
        const cols = label.split("\t").map((x) => x.trim());
        if (cols.length < 3 || !/\d/.test(cols[1])) continue;
        const id = digest(c.id + "|" + label),
          info = {
            id,
            course: c.code,
            platform: "Zoom",
            title: cols[0],
            date: cols[2],
            source,
          };
        count++;
        if (store.valid(id)) continue;
        if (!authenticated) {
          store.record(info, [], "authentication_required");
          continue;
        }
        try {
          await rows.nth(n).getByText(cols[0], { exact: true }).first().click();
          const buttons = z.getByRole("button", { name: /^播放$|^Play$/i });
          await buttons.first().waitFor();
          const opened = bc
            .waitForEvent("page", { timeout: 15000 })
            .catch(() => null);
          await buttons.first().click();
          const q = await opened;
          if (!q) throw Error("No player");
          try {
            await zoomViewer(q, info, store);
          } finally {
            await q.close();
          }
        } catch {
          store.record(info, [], "player_unavailable");
        } finally {
          const back = z
            .getByText(/^(课程录制文件|Course Recordings|Cloud Recordings)$/)
            .first();
          if (await back.isVisible()) await back.click();
          await table.waitFor();
        }
      }
      const next = z
        .locator(".ant-pagination-next:not(.ant-pagination-disabled):visible")
        .last();
      if (!(await next.count())) break;
      await next.click();
      await page.waitForTimeout(1400);
    }
    console.log(c.code, "Zoom cloud rows", count);
  } finally {
    await page.close();
  }
}
