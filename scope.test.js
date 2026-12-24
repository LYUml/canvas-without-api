import { DateTime } from "luxon";
import { agenda } from "./agenda.js";
import { execFileSync } from "node:child_process";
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
  "BE3_LAB_26271_A",
  "ITS_SEC",
  "HLS1234",
  "BSE12345",
].map((code, i) => ({ id: i + 1, code, name: "BSE1234" }));
test("formal subjects only, no prefix expansion or ID override", () => {
  assert.deepEqual(select(rows), [rows[0], rows[1], rows[4]]);
  assert.equal(subject({ id: 8, name: "abc 2345(A)" }), "ABC2345");
  for (const key of ["BSE", "1234", "AMA1234", "ITS1234", "3", "", "BSE12345"])
    assert.throws(() => select(rows, key), /eligible/);
  assert.equal(select(rows, "be3_lab")[0].id, 5);
  assert.equal(subject({ id: 5, code: "BE3_LAB" }), "BE3_LAB");
  for (const code of ["BE3_LAB_EXTRA", "BE3_LABS", "ITS_LAB", "BE3"])
    assert.equal(subject({ id: 5, code }), null);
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
    [1, 2, 5],
  );
  assert.ok(
    calls.length > 0 &&
      calls.every((r) =>
        /^(courses\/[125]\/|calendar_events.*course_[125]&)/.test(r),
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
  assert.equal(next.checkedAt[5], old.at);
  assert.equal(next.checkedAt[1], next.at);
  assert.deepEqual(next.changes, []);
  assert.deepEqual(next.refreshedCourseIds, [1]);
  assert.deepEqual(next.warnings, [[2, "calendar", "stale"]]);
  assert.deepEqual(read(json("material-warnings")), [[2, "files", "403"]]);
  assert.equal(cached(root).length, 3);
  assert.equal(
    fs.readFileSync(path.join(excluded, "manifest.json"), "utf8"),
    "invalid",
  );
});

test("Hong Kong agenda separates windows, stale sources and notices", () => {
  const courseId = 5;
  const data = {
    events: [
      { courseId, id: "a", kind: "assignment", due: "2027-01-01T16:00:00Z" },
      {
        courseId,
        id: "b",
        kind: "quiz",
        linked: "a",
        due: "2027-01-01T16:00:00Z",
        end: "2027-01-02T18:00:00Z",
      },
      { courseId, kind: "calendar", date: "2027-01-08", allDay: true },
      { courseId, kind: "assignment", due: "2027-01-08T16:00:00Z" },
      { courseId, kind: "notice", posted: "2026-12-30T01:00:00Z" },
      { courseId, kind: "notice", posted: "2026-12-01T01:00:00Z" },
      { courseId, kind: "quiz", stale: true },
      { courseId: 3, kind: "notice" },
    ],
    warnings: [
      [5, "quiz"],
      [3, "notice"],
    ],
  };
  const out = agenda(
    data,
    select(rows, "BE3_LAB"),
    DateTime.fromISO("2027-01-01T17:00:00Z"),
  );
  assert.equal(out.from, "2027-01-02");
  assert.equal(out.through, "2027-01-08");
  assert.deepEqual(
    out.upcoming.map((e) => e.kind),
    ["assignment", "calendar"],
  );
  for (const field of ["warnings", "quizWindows", "stale", "notices"])
    assert.equal(out[field].length, 1);
  assert.equal(out.courses[0].checkedAt, null);
});
test("offline CLI limits agenda and ICS to lab", (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lab-"));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const dir = path.join(temp, "CanvasWithoutApi", "data");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "courses.json"), JSON.stringify(rows));
  fs.writeFileSync(
    path.join(dir, "schedule.json"),
    JSON.stringify({
      events: rows.map((c) => ({
        courseId: c.id,
        course: c.code,
        id: String(c.id),
        title: "Mock",
        kind: "assignment",
        due: "2027-01-02T10:00:00Z",
      })),
    }),
  );
  const run = (cmd) =>
    execFileSync(process.execPath, ["cli.js", cmd, "BE3_LAB"], {
      env: { ...process.env, LOCALAPPDATA: temp },
      encoding: "utf8",
    });
  assert.equal(JSON.parse(run("agenda")).courses[0].id, 5);
  run("ics");
  const ics = fs.readFileSync(path.join(dir, "canvas-5.ics"), "utf8");
  assert.match(ics, /BE3_LAB/);
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 1);
});
