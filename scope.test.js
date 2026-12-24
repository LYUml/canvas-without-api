import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { refresh } from "./cli.js";
import { subject, select, cached } from "./scope.js";
import { demo } from "./demo.js";
import { read } from "./courses.js";
import { search } from "./search.js";

const rows = [
  "BSE1234_26271_A",
  "AMA1234B",
  "ITS1234",
  "HLS_2024",
  "BE3_LAB",
  "ITS_SEC",
  "HLS1234",
  "BSE12345",
].map((code, i) => ({ id: i + 1, code, name: "BSE1234" }));
test("formal subjects only, no prefix expansion or ID override", () => {
  assert.deepEqual(select(rows), rows.slice(0, 2));
  assert.equal(subject({ id: 8, name: "abc 2345(A)" }), "ABC2345");
  for (const key of ["BSE", "1234", "AMA1234", "ITS1234", "3", "", "BSE12345"])
    assert.throws(() => select(rows, key), /eligible/);
  const duplicate = [...rows, { id: 90, code: "BSE1234_26271_B" }];
  assert.throws(() => select(duplicate, "bse1234"), /Ambiguous/);
  for (const key of ["90", "bse1234_26271_b"])
    assert.equal(select(duplicate, key)[0].id, 90);
});
test("offline sync isolates requests, reruns cleanly and preserves other courses", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "scope-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const json = (name) => path.join(root, name + ".json");
  const put = (name, value) =>
    fs.writeFileSync(json(name), JSON.stringify(value));
  put("courses", rows);
  const excluded = path.join(
    root,
    "polyu_its1234_3",
    "05_recording",
    "Transcripts",
  );
  fs.mkdirSync(excluded, { recursive: true });
  fs.writeFileSync(path.join(excluded, "manifest.json"), "invalid");
  assert.deepEqual(search(root, "test").hits, []);
  assert.throws(() => cached(root, "3"), /eligible/);
  const calls = [];
  const api = {
    ...demo,
    async list(route) {
      if (route.startsWith("courses?"))
        return rows.map((c) => ({ ...c, course_code: c.code }));
      calls.push(route);
      return demo.list(route);
    },
  };
  await assert.rejects(refresh(api, root, "sync", "ITS1234"), /eligible/);
  assert.deepEqual(calls, []);
  assert.deepEqual(read(json("courses")), rows);
  await refresh(api, root, "sync");
  assert.deepEqual(
    cached(root).map((c) => c.id),
    [1, 2],
  );
  assert.ok(
    calls.length > 0 &&
      calls.every((r) =>
        /^(courses\/[12]\/|calendar_events.*course_[12]&)/.test(r),
      ),
  );
  const old = read(json("schedule"));
  assert.ok(old.events.some((e) => e.courseId === 2));
  put("schedule", {
    ...old,
    warnings: [[2, "calendar", "stale"]],
    events: [...old.events, { courseId: 3, id: "3:quiz:1" }],
  });
  put("material-warnings", [
    [2, "files", "403"],
    [3, "files", "403"],
  ]);
  calls.length = 0;
  await refresh(api, root, "sync", "bse1234");
  assert.ok(
    calls.length > 0 &&
      calls.every((r) => /^(courses\/1\/|calendar_events.*course_1&)/.test(r)),
  );
  const next = read(json("schedule"));
  assert.deepEqual(next.events, old.events);
  assert.deepEqual(next.changes, []);
  assert.deepEqual(next.refreshedCourseIds, [1]);
  assert.deepEqual(next.warnings, [[2, "calendar", "stale"]]);
  assert.deepEqual(read(json("material-warnings")), [[2, "files", "403"]]);
  assert.equal(cached(root).length, 2);
  assert.equal(
    fs.readFileSync(path.join(excluded, "manifest.json"), "utf8"),
    "invalid",
  );
});
