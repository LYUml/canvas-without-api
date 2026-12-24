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
      if (route.endsWith("/files")) throw Error("Canvas response 403");
      return demo.list(route);
    },
    detail: () => ({ id: 5, display_name: "Lecture.pdf", modified_at: "v1" }),
  };
  assert.equal((await materials(api, c, root, warnings)).downloaded, 1);
  assert.equal((await materials(api, c, root, warnings)).downloaded, 0);
  assert.equal(warnings.length, 2);
});
