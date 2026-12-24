import { origin } from "./client.js";
import { digest, parseRows } from "./captions.js";
const host = "polyu.ap.panopto.com";
export async function scanFolder(bc, tab, c, store) {
  const page = await bc.newPage();
  const jobs = new Map();
  try {
    const ready = page
      .waitForEvent("framenavigated", {
        predicate: (f) =>
          f
            .url()
            .startsWith("https://" + host + "/Panopto/Pages/Sessions/List"),
        timeout: 18000,
      })
      .catch(() => null);
    await page.goto(new URL(tab.html_url, origin).href, {
      waitUntil: "domcontentloaded",
    });
    const frame = await ready;
    if (!frame) throw Error("No course folder");
    const links = frame.locator('a[href*="Viewer.aspx"]:visible');
    await links
      .first()
      .waitFor({ timeout: 13000 })
      .catch(() => {});
    await page.waitForTimeout(800);
    for (let i = 0; i < 100; i++) {
      const list = await links.evaluateAll((as) =>
        as.map((a) => [a.href, a.innerText.trim()]),
      );
      for (const [url, title] of list) {
        const u = new URL(url);
        if (!title || u.hostname !== host || !u.searchParams.get("id"))
          continue;
        const source =
          u.origin +
          u.pathname +
          "?id=" +
          encodeURIComponent(u.searchParams.get("id"));
        const id = digest(source);
        jobs.set(id, {
          url,
          id,
          title,
          source,
          course: c.code,
          platform: "Panopto",
        });
      }
      const body = await frame.locator("body").innerText();
      const total = body
        .match(/of ([\d,]+)\s*(?:\n|$)/i)?.[1]
        ?.replaceAll(",", "");
      if (total && jobs.size >= Number(total)) break;
      const next = frame
        .locator(
          '[aria-label$="next page" i]:visible,[title="Next Page" i]:visible',
        )
        .first();
      if (
        !(await next.count()) ||
        !(await next.isEnabled()) ||
        (await next.getAttribute("aria-disabled")) === "true"
      )
        break;
      await next.click();
      await frame.waitForFunction(
        (url) => ![...document.links].some((a) => a.href === url),
        list[0]?.[0],
        { timeout: 6000 },
      );
      await links.first().waitFor();
      await page.waitForTimeout(500);
    }
    console.log(c.code, "Panopto folder", jobs.size);
    const entries = jobs.values();
    async function worker() {
      for (const { url, ...info } of entries) {
        if (store.valid(info.id)) continue;
        const q = await bc.newPage();
        try {
          await q.goto(url, { waitUntil: "domcontentloaded" });
          await q
            .locator("body")
            .getByText("Captions", { exact: true })
            .filter({ visible: true })
            .first()
            .click({ timeout: 18000 });
          const present = await q
            .locator("li.index-event:visible")
            .first()
            .waitFor({ timeout: 9000 })
            .then(
              () => true,
              () => false,
            );
          if (!present) {
            const panel = await q.locator("body").innerText();
            store.record(
              info,
              [],
              panel.includes("Auto-generated captions")
                ? "no_captions"
                : "player_unavailable",
            );
            continue;
          }
          await q.waitForTimeout(650);
          const raw = await q.locator("li.index-event:visible").allInnerTexts();
          const duration = Number(
            await q
              .locator('[aria-label="Session time"]')
              .first()
              .getAttribute("aria-valuemax", { timeout: 5000 }),
          );
          const cues = parseRows(raw);
          info.duration = String(Math.floor(duration));
          info.partial = !duration || cues.length < raw.length * 0.97;
          store.record(info, cues, "no_captions");
        } catch (e) {
          console.log(
            c.code,
            "viewer",
            e.name,
            e.message.split(":")[0].slice(0, 30),
          );
          store.record(info, [], "player_unavailable");
        } finally {
          await q.close().catch(() => {});
        }
        console.log(
          c.code,
          store.data[info.id]?.status,
          store.data[info.id]?.count,
        );
      }
    }
    await Promise.all([worker(), worker()]);
    return jobs;
  } finally {
    await page.close();
  }
}
