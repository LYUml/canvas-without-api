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
  const item = () => read(path.join(dir, ".canvas", "files.json")).files[5];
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
  assert.equal(classify("Assignment 1", "Week 3"), "01_Assignment_Brief"));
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
