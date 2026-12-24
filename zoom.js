import { digest, parseRows } from "./captions.js";
import { origin } from "./client.js";

export function indexedRows(entries) {
  const out = [];
  for (const row of entries) {
    if (row.time)
      out.push({
        time: row.time,
        text: [row.speaker, row.text].filter(Boolean).join(": "),
      });
    else if (out.length) out.at(-1).text += " " + row.text;
  }
  return out;
}
async function virtualRows(node) {
  let box = node.parentElement;
  while (
    box &&
    box !== document.body &&
    !(
      box.clientHeight &&
      box.scrollHeight > box.clientHeight + 3 &&
      /auto|scroll/.test(getComputedStyle(box).overflowY)
    )
  )
    box = box.parentElement;
  if (!box || box === document.body) return null;
  // Enlarge only this local transcript pane so the player renders overlapping batches.
  box.style.setProperty("height", "20000px", "important");
  box.style.setProperty("max-height", "none", "important");
  box.style.setProperty("flex", "none", "important");
  window.dispatchEvent(new Event("resize"));
  const result = new Map();
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const scan = () => {
    for (const row of box.querySelectorAll(
      ".transcript-list-item[data-index]",
    )) {
      if (
        row.dataset.active === "false" ||
        !/^\d{1,6}$/.test(row.dataset.index) ||
        !row.getClientRects().length
      )
        continue;
      const text = row.querySelector(".timeline .text")?.innerText?.trim();
      if (!text) continue;
      const header = row.querySelector(".user-info")?.innerText || "";
      const time = header.match(/(?:\d+:)?\d{1,2}:\d{2}/)?.[0];
      result.set(Number(row.dataset.index), {
        time,
        text,
        speaker: time ? header.split(time)[0].trim() : "",
      });
    }
  };
  const observer = new MutationObserver(scan);
  observer.observe(box, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["data-index", "data-active"],
  });
  let end = false;
  await wait(1200);
  for (let pass = 0; pass < 3; pass++) {
    end = false;
    box.scrollTop = 0;
    await wait(650);
    for (let i = 0; i < 200; i++) {
      scan();
      const top = box.scrollTop;
      if (top + box.clientHeight >= box.scrollHeight - 2) {
        await wait(650);
        scan();
        if (box.scrollTop + box.clientHeight >= box.scrollHeight - 2) {
          end = true;
          break;
        }
      }
      box.scrollTop += box.clientHeight * (pass === 0 ? 0.55 : 0.32);
      await wait(pass === 0 ? 320 : 430);
    }
    if (end && result.size && result.size === Math.max(...result.keys()) + 1)
      break;
  }
  // Estimate missing positions from index and total scroll height.
  if (result.size) {
    const max = Math.max(...result.keys());
    const targets = [];
    for (let i = 0; i <= max; i++) {
      if (result.has(i)) continue;
      const start = i;
      while (i < max && !result.has(i + 1)) i++;
      targets.push((start + i) / 2);
    }
    for (const idx of targets.slice(0, 60)) {
      box.scrollTop = Math.max(
        0,
        (box.scrollHeight * (idx + 0.5)) / (max + 1) - box.clientHeight / 2,
      );
      await wait(240);
      scan();
    }
  }
  observer.disconnect();
  return {
    rows: Array.from(result.entries())
      .sort((a, b) => a[0] - b[0])
      .map((a) => a[1]),
    end,
    missing: result.size ? Math.max(...result.keys()) + 1 - result.size : 0,
  };
}
export function zoomLines(batch) {
  return batch.map(({ label, text }) => {
    const m = label?.match(
      /^([\s\S]*?),\s*(?:(\d+) hours? )?(\d+) minutes? (\d+) seconds?,\s*([\s\S]+)$/i,
    );
    if (!m) return text;
    return (
      [m[2] || "0", m[3], m[4]].map((n) => n.padStart(2, "0")).join(":") +
      "\n" +
      (m[1] ? m[1] + ": " : "") +
      m[5]
    );
  });
}
export async function zoomViewer(q, info, store, passcode) {
  await readClip(q, info, store, passcode);
  if (
    (!store.data[info.id]?.file &&
      store.data[info.id]?.status !== "no_captions") ||
    store.data[info.id].status === "player_unavailable"
  )
    return;
  if (
    store.data[info.id].lastAttempt &&
    store.data[info.id].lastAttempt.status !== "partial"
  )
    return;
  const multi = q.locator(".vjs-multiple-clip-control").first();
  const text = await multi.innerText({ timeout: 1000 }).catch(() => "");
  const total = Math.max(1, ...(text.match(/\d+/g) || []).map(Number));
  store.annotate?.(info.id, {
    clips: Math.max(total, store.data[info.id].clips || 1),
  });
  for (let clip = 2; clip <= Math.min(total, 30); clip++) {
    const entry = {
      course: info.course,
      source: info.source,
      date: info.date,
      platform: info.platform,
      id: digest(info.id + "#" + clip),
      parent: info.id,
      clip,
      title: info.title + " · " + clip,
    };
    try {
      const button = multi.locator(".button-next button").first();
      const old = await q.evaluate(() => {
        const el = document.querySelector(".transcript-list-item");
        return el?.ariaLabel || el?.innerText || "";
      });
      await button.evaluate((b) => b.click());
      await q.waitForFunction(
        (old) => {
          const el = document.querySelector(".transcript-list-item");
          const label = el?.ariaLabel || el?.innerText;
          return label && label !== old;
        },
        old,
        { timeout: 16000 },
      );
      await q
        .locator(".transcript-list-item")
        .first()
        .waitFor({ timeout: 25000 });
      if (!store.valid(entry.id)) await readClip(q, entry, store);
    } catch {
      store.record(entry, [], "clip_unavailable");
      break;
    }
  }
}
export function mediaDuration(nodes) {
  const media = nodes.filter(
    (n) => Number.isFinite(n.duration) && n.duration > 0,
  );
  const playing = media.filter((n) => !n.paused && !n.ended);
  const visible = media.filter((n) => n.getClientRects().length);
  const candidates = playing.length
    ? playing
    : visible.length
      ? visible
      : media;
  return Math.max(0, ...candidates.map((n) => n.duration));
}
async function readClip(q, info, store, passcode) {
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
      const confirm = q.locator("#passcode_btn");
      if (await confirm.isVisible()) await confirm.click();
      else await gate.press("Enter");
      await gate.waitFor({ state: "hidden", timeout: 12000 }).catch(() => {});
      if (await gate.isVisible()) {
        const body = await q.locator("body").innerText();
        return store.record(
          info,
          [],
          /不存在|does not exist|not found/i.test(body)
            ? "recording_missing"
            : "passcode_required",
        );
      }
    }
    const button = q
      .getByText(/^(Audio Transcript|音频转录|音訊轉錄|音频文字记录)$/i)
      .first();
    if (await button.isVisible()) await button.click();
    if (
      !(await panel.waitFor({ timeout: 18000 }).then(
        () => true,
        () => false,
      ))
    ) {
      const d = await q.locator("video,audio").evaluateAll(mediaDuration);
      if (d) {
        info.duration = String(Math.floor(d));
        return store.record(info, [], "no_captions");
      }
      throw Error("unavailable");
    }
    await q.waitForTimeout(500);
    const parts = q.locator(
      '.transcript-list-item:visible, .transcript-item:visible, [class*="transcript-item-container"]:visible, .transcript-list li:visible',
    );
    const virtual = q
      .locator(".transcript-list-item[data-index]:visible")
      .first();
    if (
      (await virtual.count()) &&
      !(await virtual.evaluate((n) => n.ariaLabel))
    ) {
      const capture = await virtual.evaluate(virtualRows);
      if (capture?.rows.length) {
        const duration = await q
          .locator("video,audio")
          .evaluateAll(mediaDuration);
        info.duration = String(Math.floor(duration));
        info.virtual = true;
        info.missingIndices = capture.missing;
        info.partial = !capture.end || capture.missing > 0 || !duration;
        return store.record(info, indexedRows(capture.rows), "no_captions");
      }
    }
    const rows = [];
    const seen = new Set();
    let complete = false;
    for (let i = 0; i < 500; i++) {
      const batch = zoomLines(
        await parts.evaluateAll((ns) =>
          ns.map((n) => ({ label: n.ariaLabel, text: n.innerText })),
        ),
      );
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
    const duration = await q.locator("video,audio").evaluateAll(mediaDuration);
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
    const running = new Set();
    let count = 0;
    for (let i = 0; i < 100; i++) {
      const rows = table.locator("tbody tr:visible");
      await rows
        .first()
        .waitFor({ timeout: 4000 })
        .catch(() => {});
      const titles = await rows.allInnerTexts();
      for (const [n, label] of titles.entries()) {
        const cols = label.split("\t").map((x) => x.trim());
        if (cols.length < 3 || !/\d/.test(cols[1])) continue;
        const id = digest(c.id + "|" + label),
          info = {
            id,
            course: c.code,
            platform: "Zoom",
            title: cols[0].replace(
              /(?:passcode|password|密码|密碼)\s*[:：]?\s*\S+/gi,
              "[redacted]",
            ),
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
          if ((await rows.nth(n).innerText()) !== label)
            throw Error("Recording order changed");
          await rows.nth(n).getByText(cols[0], { exact: true }).first().click();
          const buttons = z.getByRole("button", { name: /播放|Play/i });
          await buttons.first().waitFor();
          const opened = page
            .waitForEvent("popup", { timeout: 15000 })
            .catch(() => null);
          await buttons.first().click();
          const q = await opened;
          if (!q) throw Error("No player");
          const task = (async () => {
            try {
              await zoomViewer(
                q,
                info,
                store,
                cols[0].match(
                  /(?:passcode|password|密码|密碼)\s*[:：]?\s*([^\s)]+)/i,
                )?.[1],
              );
              console.log(
                c.code,
                n,
                store.data[id]?.status,
                store.data[id]?.count,
              );
            } finally {
              await q.close();
            }
          })().catch(() => store.record(info, [], "player_unavailable"));
          running.add(task);
          task.finally(() => running.delete(task));
          if (running.size >= 3) await Promise.race(running);
        } catch {
          store.record(info, [], "player_unavailable");
        } finally {
          const back = z
            .getByText(/^(课程录制文件|Course Recordings|Cloud Recordings)$/)
            .first();
          if (await back.isVisible()) await back.click();
          await table.waitFor();
          await rows.first().waitFor({ timeout: 8000 });
          await z
            .locator(".ant-pagination:visible")
            .first()
            .waitFor({ timeout: 2000 })
            .catch(() => {});
          if (
            i > 0 &&
            (await z
              .locator(".ant-pagination-item-active:visible")
              .last()
              .innerText()) !== String(i + 1)
          ) {
            await z
              .locator(".ant-pagination-item:visible")
              .getByText(String(i + 1), { exact: true })
              .last()
              .click();
            await page.waitForTimeout(1200);
          }
        }
      }
      const next = z
        .locator(".ant-pagination-next:not(.ant-pagination-disabled):visible")
        .last();
      if (!(await next.count())) break;
      await next.click();
      await page.waitForTimeout(1400);
    }
    await Promise.all(running);
    console.log(c.code, "Zoom cloud rows", count);
  } finally {
    await page.close();
  }
}
