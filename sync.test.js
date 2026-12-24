import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { demo } from "./demo.js";
import { materials, read, classify } from "./courses.js";
import { schedule, snapshot, exportCalendar } from "./schedule.js";
import { client, origin } from "./client.js";
const c = { code: "TEST", id: 42 };
test("incremental sync protects personal edits and prior versions", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "canvas-"));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const warnings = [];
  const sync = (api) => materials(api, c, root, warnings);
  assert.equal((await sync(demo)).added, 1);
  const dir = path.join(root, "polyu_test_42");
  const item = () =>
    read(path.join(dir, "00_info", "sync-manifest.json")).files[5];
  const original = path.join(dir, item().path);
  fs.writeFileSync(original, "my edits");
  assert.equal((await sync({ ...demo, download: assert.fail })).modified, 1);
  const update = {
    list: (r) =>
      r.endsWith("/files")
        ? [{ id: 5, display_name: "../new.txt", updated_at: "v2" }]
        : demo.list(r),
    download: () => Buffer.from("new"),
  };
  assert.equal((await sync(update)).updated, 1);
  assert.equal(fs.readFileSync(original, "utf8"), "my edits");
  assert.equal(fs.readFileSync(path.join(dir, item().path), "utf8"), "new");
  await sync({ list: () => [] });
  assert.ok(item().missing);
  assert.deepEqual(warnings, []);
});
test("brief outranks module week", () =>
  assert.equal(classify("Assignment 1", "Week 3"), "03_ass"));
test("HK dates, announcements, diffs and ICS", async () => {
  const events = await schedule(demo, c, [], []);
  assert.match(events[0].due, /23:59:00.000\+08:00/);
  assert.deepEqual(events.at(-1).flags, ["cancel", "change", "deadline"]);
  assert.equal(snapshot(events, events).changes.length, 0);
  const changed = structuredClone(events);
  changed[0].due = null;
  assert.equal(snapshot(changed, events).changes[0].type, "due");
  const ics = exportCalendar(events);
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 3);
  assert.match(ics, /20270201T155900Z/);
});
test("partial failures keep last known data out of export", async () => {
  const previous = await schedule(demo, c, [], []);
  const warnings = [];
  const events = await schedule(
    {
      list() {
        throw Error("403");
      },
    },
    c,
    previous,
    warnings,
  );
  assert.equal(warnings.length, 4);
  assert.equal(events.length, 4);
  assert.doesNotMatch(exportCalendar(events), /BEGIN:VEVENT/);
});
test("pagination and Canvas JSON prefix", async () => {
  let n = 0;
  const api = client({
    async get() {
      n++;
      return {
        status: () => 200,
        ok: () => true,
        dispose() {},
        headers: () => ({
          link: n === 1 ? "<" + origin + '/next>; rel="next"' : "",
        }),
        text: () => "while(1);[" + n + "]",
      };
    },
  });
  assert.deepEqual(await api.list("courses"), [1, 2]);
});
test("login redirect rejected", async () => {
  await assert.rejects(
    client({
      get: () => ({ status: () => 302, ok: () => false, dispose() {} }),
    }).list("courses"),
    /expired/,
  );
});
import { transform } from "./vault.js";
test("local session round trip", () => {
  const sample = "synthetic session 測試";
  const stored = transform(sample);
  if (process.platform === "win32") assert.notEqual(stored, sample);
  assert.equal(transform(stored, true), sample);
});
test("notice dates remain unconfirmed", async () => {
  const notice = (await schedule(demo, c, [], [])).at(-1);
  assert.deepEqual(notice.dateHints, ["next Monday", "5 February"]);
  assert.equal(notice.due, null);
});
test("graded quiz only appears once in ICS", async () => {
  const events = await schedule(
    {
      list: (r) =>
        r.includes("quizzes")
          ? [
              {
                id: 2,
                title: "Quiz",
                assignment_id: 1,
                due_at: "2027-02-01T15:59:00Z",
              },
            ]
          : demo.list(r),
    },
    c,
    [],
    [],
  );
  assert.equal(exportCalendar(events).match(/BEGIN:VEVENT/g).length, 2);
});
test("cross-origin pagination is refused", async () => {
  const api = client({
    get: () => ({
      status: () => 200,
      ok: () => true,
      dispose() {},
      headers: () => ({ link: '<https://example.org/next>; rel="next"' }),
      text: () => "[]",
    }),
  });
  await assert.rejects(api.list("courses"), /origin/);
});
test("identical files retain two source IDs and one physical copy", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "canvas-"));
  t.after(() => fs.rmSync(root, { recursive: true }));
  await materials(
    {
      list: async (r) =>
        r.endsWith("/files")
          ? [
              { id: 1, display_name: "Lecture.pdf" },
              { id: 2, display_name: "Second.pdf" },
            ]
          : [],
      download: demo.download,
    },
    c,
    root,
    [],
  );
  const files = read(
    path.join(root, "polyu_test_42", "00_info", "sync-manifest.json"),
  ).files;
  assert.equal(files[1].path, files[2].path);
  assert.notEqual(files[1].url, files[2].url);
});
test("real request transport handles Canvas JSON and binary downloads on loopback", async (t) => {
  const { createServer } = await import("node:http");
  const { request } = await import("playwright");
  const server = createServer((req, res) => {
    if (req.url.includes("/download?")) {
      res.setHeader("Content-Type", "application/octet-stream");
      res.end(Buffer.from([0, 1, 255]));
    } else {
      res.setHeader("Content-Type", "application/json");
      res.end('while(1);[{"id":42}]');
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const ctx = await request.newContext();
  t.after(() => ctx.dispose());
  const api = client({
    get: (url, options) =>
      ctx.get(
        url.replace(origin, "http://127.0.0.1:" + server.address().port),
        options,
      ),
  });
  assert.deepEqual(await api.list("courses"), [{ id: 42 }]);
  assert.deepEqual(await api.download(42, 5), Buffer.from([0, 1, 255]));
});
import { linkedFiles } from "./links.js";
test("attachment discovery ignores images, signed query strings and other courses", () => {
  assert.deepEqual(
    linkedFiles(
      '<a href="/courses/42/files/71/download?token=a">one</a><a href="/api/v1/courses/42/files/71">two</a><img src="/files/77"><a href="https://example.org/files/12">external</a><a href="/courses/7/files/8">other</a>',
      42,
    ),
    ["71"],
  );
});
test("module-only course refreshes metadata without re-downloading", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "canvas-"));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const warnings = [];
  const api = {
    ...demo,
    async list(route) {
      if (route.endsWith("/tabs")) return [];
      if (route.endsWith("/files")) throw Error("Canvas response 403");
      return demo.list(route);
    },
    detail: () => ({ id: 5, display_name: "Lecture.pdf", modified_at: "v1" }),
  };
  assert.equal((await materials(api, c, root, warnings)).downloaded, 1);
  assert.equal((await materials(api, c, root, warnings)).downloaded, 0);
  assert.equal(warnings.length, 2);
});
import { archive, parseRows, digest } from "./captions.js";
import { sources } from "./recordings.js";
test("quiz list unavailable uses assignment timing without guessing duration", async () => {
  const warnings = [];
  const events = await schedule(
    {
      list: (r) => {
        if (r.includes("quizzes")) throw Error("404");
        if (r.includes("assignments"))
          return [
            {
              id: 15,
              name: "Test",
              quiz_id: 9,
              due_at: "2026-10-01T01:00:00Z",
            },
          ];
        return [];
      },
    },
    c,
    [],
    warnings,
  );
  assert.equal(events[1].source, "assignment");
  assert.equal(events[1].minutes, null);
  assert.equal(events[1].linked, events[0].id);
  assert.equal(exportCalendar(events).match(/BEGIN:VEVENT/g).length, 1);
  assert.equal(warnings.length, 1);
});
test("caption storage verifies hashes and marks long tail gaps", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "recordings-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const store = archive(dir),
    id = digest("test");
  const rows = parseRows(["Hello\n0:01", "Hello\n0:01", "second\n1:03:09"]);
  assert.equal(rows.length, 2);
  assert.equal(parseRows(["0:01\nHello"], true)[0].text, "Hello");
  store.record({ id, duration: "1:08:00" }, rows);
  assert.equal(store.data[id].status, "partial");
  store.record({ id, duration: "1:03:12" }, rows);
  assert.ok(store.valid(id));
  fs.appendFileSync(path.join(dir, store.data[id].file), "notes");
  assert.ok(!store.valid(id));
});
test("only Zoom playback and same-course embeds are eligible", () => {
  const found = sources(
    '<a href="https://polyu.zoom.us/rec/share/test">Recording</a><a href="https://zoom.us.example.org/rec/share/test">bad</a><iframe src="/courses/9/external_tools/retrieve?resource_link_lookup_uuid=1"></iframe>',
    c,
  );
  assert.equal(found.length, 1);
});
import { zoomViewer } from "./zoom.js";
import { chromium } from "playwright";
import { search } from "./search.js";
test("browser fixture exports visible Zoom captions, searches context and skips unchanged files", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "captions-"));
  t.after(() => fs.rmSync(root, { recursive: true }));
  fs.writeFileSync(
    path.join(root, "courses.json"),
    JSON.stringify([{ id: 42, code: "TEST1000" }]),
  );
  const dir = path.join(
    root,
    "polyu_test1000_42",
    "05_recording",
    "Transcripts",
  );
  const store = archive(dir);
  const browser = await chromium
    .launch({ channel: "chrome" })
    .catch(() => null);
  if (!browser) return t.skip("Chrome unavailable");
  t.after(() => browser.close());
  const q = await browser.newPage();
  await q.setContent(
    '<div class="transcript-list"><div class="transcript-item">00:00:04<br>First line</div><div class="transcript-item">00:01:04<br>Assignment brief</div></div>',
  );
  const id = digest("fixture");
  await zoomViewer(
    q,
    { id, platform: "Zoom", course: "TEST", title: "Lecture" },
    store,
  );
  assert.equal(store.data[id].count, 2);
  assert.equal(store.data[id].status, "partial");
  assert.equal(search(root, "assignment").hits[0].time, "00:01:04");
  const previous = store.data[id].file;
  await zoomViewer(
    q,
    { id, platform: "Zoom", course: "TEST", title: "Lecture" },
    store,
  );
  assert.equal(store.data[id].file, previous);
});
test("empty Canvas page has no recording links", () =>
  assert.deepEqual(sources(null, c), []));
import { groupTranscripts } from "./catalog.js";
import { zoomLines } from "./zoom.js";
test("Zoom short clips and hour-long lectures retain timestamps and speaker labels", () => {
  assert.deepEqual(
    zoomLines([
      { label: "A, 2 minutes 5 seconds, first" },
      { label: "B, 1 hours 3 minutes 12 seconds, second" },
    ]),
    ["00:02:05\nA: first", "01:03:12\nB: second"],
  );
});
test("dedup keeps distinct same-title lectures, consolidates platform copies and retains provenance", () => {
  const words = Array.from({ length: 300 }, (_, i) => "item" + i);
  const source = (id, platform, seq, status = "saved") => ({
    id,
    platform,
    status,
    title: "Lecture",
    rows: [
      { time: "0:01", text: seq.slice(0, 150).join(" ") },
      { time: "54:00", text: seq.slice(150).join(" ") },
    ],
  });
  const a = source("a", "Zoom", words);
  const b = source(
    "b",
    "Panopto",
    words.map((w, i) => (i % 22 === 0 ? "changed" : w)),
    "partial",
  );
  const c = source("c", "Zoom", words.toReversed());
  const result = groupTranscripts([b, c, a]);
  assert.equal(result.groups.length, 2);
  assert.deepEqual(
    result.groups.find((g) => g.primary.id === "a").sources.map((x) => x.id),
    ["a", "b"],
  );
});
import { indexedRows } from "./zoom.js";
test("virtual transcript continuation stays with its timestamp and speaker", () => {
  assert.deepEqual(
    indexedRows([
      { time: "00:05", speaker: "A", text: "Hello" },
      { text: "there" },
      { time: "00:09", speaker: "B", text: "Hi" },
    ]),
    [
      { time: "00:05", text: "A: Hello there" },
      { time: "00:09", text: "B: Hi" },
    ],
  );
});
test("published Panopto iframe discovered without visiting a quiz", () => {
  const html =
    '<iframe src="https://polyu.ap.panopto.com/Panopto/Pages/Embed.aspx?id=test&amp;autoplay=false"></iframe>';
  assert.equal(sources(html, c)[0].platform, "Panopto");
});
