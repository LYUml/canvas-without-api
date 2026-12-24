import { origin } from "./client.js";
import { digest, parseRows } from "./captions.js";
const host = "polyu.ap.panopto.com";
export function viewerUrl(url) {
  const u = new URL(url);
  const id = u.searchParams.get("id");
  if (
    u.origin !== "https://" + host ||
    !/^\/Panopto\/Pages\/(Embed|Viewer)\.aspx$/i.test(u.pathname) ||
    !id
  )
    return null;
  return u.origin + "/Panopto/Pages/Viewer.aspx?id=" + encodeURIComponent(id);
}
export async function capturePanopto(q, info, store) {
  if (
    q.url().includes("/Auth/Login") ||
    (await q.locator("#providerDropdown").isVisible())
  )
    return store.record(info, [], "authentication_required");
  await q
    .getByText("Captions", { exact: true })
    .filter({ visible: true })
    .first()
    .click({ timeout: 18000 });
  const rows = q.locator("li.index-event:visible");
  if (
    !(await rows
      .first()
      .waitFor({ timeout: 9000 })
      .then(
        () => true,
        () => false,
      ))
  ) {
    const body = await q.locator("body").innerText();
    return store.record(
      info,
      [],
      body.includes("Auto-generated captions")
        ? "no_captions"
        : "player_unavailable",
    );
  }
  const slider = q.locator('[aria-label="Session time"]').first();
  const duration = Number(
    await slider
      .getAttribute("aria-valuemax", { timeout: 5000 })
      .catch(() => null),
  );
  if (duration) info.duration = String(Math.floor(duration));
  const batches = new Set();
  let stable = 0,
    previous = "";
  for (let i = 0; i < 400; i++) {
    const texts = await rows.allInnerTexts();
    const signature = JSON.stringify(texts);
    const bottom = await rows.last().evaluate((el) => {
      let box = el.parentElement;
      while (box && box !== document.body) {
        if (
          box.scrollHeight > box.clientHeight + 1 &&
          /auto|scroll/.test(getComputedStyle(box).overflowY)
        ) {
          const before = box.scrollTop;
          box.scrollTop += Math.max(1, box.clientHeight * 0.7);
          return box.scrollTop === before;
        }
        box = box.parentElement;
      }
      return true;
    });
    if (signature !== previous)
      for (const text of texts) batches.add(text.trim());
    stable = bottom && signature === previous ? stable + 1 : 0;
    if (stable >= 3) break;
    previous = signature;
    await q.waitForTimeout(bottom ? 350 : 150);
  }
  const unique = [...batches];
  const cues = parseRows(unique);
  info.partial = !duration || stable < 3 || cues.length < unique.length * 0.97;
  store.record(info, cues, "no_captions");
}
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
        const source = viewerUrl(url);
        if (!source) continue;
        const id =
          Object.values(store.data).find(
            (x) => x.platform === "Panopto" && x.source === source,
          )?.id ?? digest(source);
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
          await capturePanopto(q, info, store);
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
