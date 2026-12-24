import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { chromium } from "playwright";
import { archive, digest } from "./captions.js";
import { capturePanopto, viewerUrl } from "./panopto.js";
import { zoomViewer, mediaDuration } from "./zoom.js";
import { sources, recordingId } from "./recordings.js";
import { audit } from "./audit.js";
import { groupTranscripts } from "./catalog.js";
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "recording-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(root, "courses.json"),
    JSON.stringify([{ id: 1, code: "BE3_LAB" }]),
  );
  const dir = path.join(root, "polyu_be3_lab_1", "05_recording", "Transcripts");
  return { root, dir, store: archive(dir) };
}
const info = {
  platform: "Panopto",
  course: "BE3_LAB",
  title: "Lecture",
  id: digest("one"),
  duration: "61",
};
const rows = [
  { time: "0:01", text: "start" },
  { time: "1:00", text: "end" },
];
test("canonical Panopto identity survives query, player mode and legacy IDs", () => {
  const base = "https://polyu.ap.panopto.com/Panopto/Pages/";
  const url = base + "Viewer.aspx?id=abc";
  const embed = base + "Embed.aspx?autoplay=false&id=abc";
  assert.equal(viewerUrl(embed), url);
  const items = sources(
    '<a href="' + url + '">a</a><iframe src="' + embed + '"></iframe>',
    { id: 1 },
  );
  assert.equal(items.length, 2);
  for (const item of items) {
    assert.equal(recordingId(item, {}), digest(url));
    assert.equal(
      recordingId(item, {
        old: { id: "old", platform: "Panopto", source: url },
      }),
      "old",
    );
  }
  assert.notEqual(
    recordingId({ ...items[0], url: url + "2" }, {}),
    digest(url),
  );
});
test("recheck preserves good captures on regression, retries errors, versions changes, repairs damaged files", (t) => {
  const { store, dir, root } = fixture(t);
  store.record(info, rows);
  const old = store.data[info.id].file;
  store.record({ ...info, id: digest("two") }, [], "player_unavailable");
  const retry = archive(dir, { recheck: true });
  assert.equal(retry.valid(info.id), false);
  assert.ok(retry.data[digest("two")]);
  retry.record(info, [], "authentication_required");
  assert.equal(retry.data[info.id].status, "saved");
  assert.equal(retry.valid(info.id), false);
  retry.record(info, rows.slice(0, 1));
  assert.equal(retry.data[info.id].file, old);
  assert.equal(audit(root)[0].issues.length, 2);
  retry.record(info, rows);
  assert.equal(retry.valid(info.id), true);
  assert.equal(retry.data[info.id].file, old);
  assert.equal(retry.data[info.id].lastAttempt, undefined);
  assert.equal(retry.stats.unchanged, 1);
  assert.equal(retry.stats.retained, 2);
  const changed = [...rows, { time: "1:01", text: "extra" }];
  retry.record(info, changed);
  const file = retry.data[info.id].file;
  assert.notEqual(file, old);
  assert.ok(fs.existsSync(path.join(dir, old)));
  fs.writeFileSync(path.join(dir, file), "notes");
  assert.equal(retry.valid(info.id), false);
  assert.equal(audit(root)[0].counts.modified_or_missing, 1);
  retry.record(info, changed);
  assert.equal(fs.readFileSync(path.join(dir, file), "utf8"), "notes");
  assert.equal(retry.valid(info.id), true);
});
test("missing Zoom child invalidates a parent and is visible in audit", (t) => {
  const { store, root } = fixture(t);
  const parent = { ...info, platform: "Zoom", clips: 2 };
  store.record(parent, rows);
  assert.equal(store.valid(parent.id), false);
  assert.ok(audit(root)[0].issues[0].flags.includes("missing_clip_2"));
  store.record(
    { ...parent, parent: parent.id, id: digest(parent.id + "#2") },
    rows,
  );
  assert.ok(store.valid(parent.id));
});
test("a competing similar but much shorter source cannot hide a valid match", () => {
  const words = Array.from({ length: 300 }, (_, i) => "word" + i);
  const source = (id, time, seq) => ({
    id,
    status: "saved",
    rows: [{ time, text: seq.join(" ") }],
  });
  const near = words.map((w, i) => (i % 30 ? w : "other"));
  const result = groupTranscripts([
    source("a", "60:00", words),
    source("b", "30:00", near),
    source(
      "c",
      "30:00",
      words.map((w, i) => (i === 1 ? "new" : w)),
    ),
  ]);
  assert.equal(result.groups.length, 2);
  assert.equal(result.groups[1].sources.length, 2);
});
test("offline players capture late Panopto cues and virtual Zoom continuation rows", async (t) => {
  const { store } = fixture(t);
  const browser = await chromium
    .launch({ channel: "chrome" })
    .catch(() => null);
  if (!browser) return t.skip("Chrome unavailable");
  t.after(() => browser.close());
  const q = await browser.newPage();
  await q.setContent(
    '<button>Captions</button><div aria-label="Session time" aria-valuemax="60"></div><ul><li class="index-event">first<br>0:01</li></ul><script>setTimeout(()=>document.querySelector("ul").insertAdjacentHTML("beforeend","<li class=index-event>last<br>0:59</li>"),450)</script>',
  );
  await capturePanopto(q, { ...info }, store);
  assert.equal(store.data[info.id].count, 2);
  assert.ok(store.valid(info.id));
  const z = { ...info, id: digest("zoom"), platform: "Zoom" };
  await q.setContent(
    '<video></video><div class="transcript-list" style="overflow-y:auto;height:30px">' +
      ["00:01", "", "00:59"]
        .map(
          (time, i) =>
            '<div style="height:50px" class="transcript-list-item" data-index="' +
            i +
            '"><div class="user-info">' +
            time +
            '</div><div class="timeline"><span class="text">part' +
            i +
            "</span></div></div>",
        )
        .join("") +
      '</div><script>Object.defineProperty(document.querySelector("video"),"duration",{value:60})</script>',
  );
  await zoomViewer(q, z, store);
  assert.equal(store.data[z.id].missingIndices, 0);
  assert.equal(store.data[z.id].count, 2);
  assert.ok(store.valid(z.id));
});

test("Zoom ignores inactive hidden media when measuring the playing clip", () => {
  const hidden = { paused: true, duration: 12000, getClientRects: () => [] };
  const visible = { paused: true, duration: 120, getClientRects: () => [{}] };
  assert.equal(mediaDuration([hidden, visible]), 120);
  assert.equal(
    mediaDuration([
      hidden,
      visible,
      { ...visible, paused: false, duration: 55 },
    ]),
    55,
  );
  assert.equal(mediaDuration([]), 0);
});
