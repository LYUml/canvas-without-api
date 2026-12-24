import { agenda, lastCheck } from "./agenda.js";
import { subject, select, cached, inScope } from "./scope.js";
import fs from "node:fs";
import path from "node:path";
import {
  login,
  connect,
  client,
  home,
  session,
  remember,
  save,
} from "./client.js";
import { materials, read } from "./courses.js";
import { schedule, snapshot, exportCalendar } from "./schedule.js";
import { demo } from "./demo.js";
async function run() {
  const cmd = process.argv[2];
  const root = path.resolve(home, cmd === "demo" ? "demo" : "data");
  const selector = process.argv[3];
  if (process.argv.length > (cmd === "recordings" ? 5 : 4))
    throw Error("Too many arguments");
  if (!cmd || ["help", "--help", "-h"].includes(cmd)) {
    console.log(`node cli.js list                         离线预览课程
node cli.js agenda [课程]                七日日程与近期通知（离线 JSON）
node cli.js full [课程]                  资料、日程、录播字幕
node cli.js sync [课程]                  资料和日程
node cli.js courses|schedule [课程]      仅资料或日程
node cli.js audit [课程]                 离线字幕检查
node cli.js recheck 课程                 重新检查该课的全部字幕
node cli.js recordings [课程] [zoom|panopto|links|folder]
node cli.js ics [课程]                   导出本地日历
node cli.js login|logout|demo
node cli.js zoom-login|panopto-login [课程]
课程可填完整课号、班别代码或 Canvas ID，例如 BE3_LAB。省略时处理全部入选课程。`);
    return;
  }
  if (cmd === "list" && selector !== undefined)
    throw Error("list takes no course argument");
  if (cmd === "list") {
    const rows = read(path.join(root, "courses.json"), []);
    if (!rows.length) throw Error("No course cache yet");
    console.table(
      rows.map((c) => ({
        id: c.id,
        code: c.code,
        subject: subject(c) ?? "excluded",
      })),
    );
    return;
  }
  if (cmd === "panopto-login") {
    const { runRecordings } = await import("./recordings.js");
    return runRecordings(process.argv[3], "panopto", true);
  }
  if (cmd === "audit") {
    const { audit } = await import("./audit.js");
    console.log(JSON.stringify(audit(root, selector), null, 2));
    return;
  }
  if (cmd === "recheck") {
    if (!selector) throw Error("Specify a course for recheck");
    const { runRecordings } = await import("./recordings.js");
    return runRecordings(selector, "all", false, true);
  }
  if (cmd === "recordings") {
    const { runRecordings } = await import("./recordings.js");
    return runRecordings(process.argv[3], process.argv[4]);
  }
  if (cmd === "zoom-login") {
    const { zoomLogin } = await import("./zoom-auth.js");
    cached(root, selector);
    await zoomLogin();
    const { runRecordings } = await import("./recordings.js");
    return runRecordings(process.argv[3], "zoom");
  }
  if (cmd === "login") return login(process.argv[3]);
  if (cmd === "logout") return fs.rmSync(session, { force: true });
  const file = path.join(root, "schedule.json");
  if (cmd === "agenda" || cmd === "ics") {
    const data = read(file);
    if (!data)
      throw Error("No saved schedule. Run node cli.js schedule first.");
    if (cmd === "agenda") {
      console.log(
        JSON.stringify(agenda(data, cached(root, selector)), null, 2),
      );
      return;
    }
    const scope = cached(root, selector);
    const target = path.join(
      root,
      selector === undefined ? "canvas.ics" : "canvas-" + scope[0].id + ".ics",
    );
    const allowed = inScope(scope);
    fs.writeFileSync(
      target,
      exportCalendar(data.events.filter((e) => allowed(e.courseId))),
    );
    console.log(target);
    return;
  }
  if (!["demo", "full", "sync", "courses", "schedule"].includes(cmd))
    throw Error(
      "Usage: node cli.js full|list|login|zoom-login|recordings|sync|courses|schedule|ics|logout|demo",
    );
  const ctx = cmd === "demo" ? null : await connect();
  try {
    const api = ctx ? client(ctx) : demo;
    await refresh(api, root, cmd, selector, ctx);
  } finally {
    await ctx?.dispose();
  }
  if (cmd === "full") {
    const { runRecordings } = await import("./recordings.js");
    await runRecordings(selector);
  }
}
export async function refresh(api, root, cmd, selector, ctx) {
  const file = path.join(root, "schedule.json");
  const active = (
    await api.list(
      "courses?enrollment_state=active&include[]=term&include[]=teachers",
    )
  )
    .filter((c) => c.name && /^\d+$/.test(c.id))
    .map((c) => ({
      id: c.id,
      code: c.course_code || String(c.id),
      name: c.name,
      term: c.term?.name,
      teachers: c.teachers?.map((t) => t.display_name),
    }));
  const courses = select(active, selector);
  if (ctx) await remember(ctx);
  const registry = path.join(root, "courses.json");
  const selected = inScope(courses);
  const retained =
    selector === undefined
      ? []
      : read(registry, []).filter((c) => subject(c) && !selected(c.id));
  const keep = inScope(retained);
  const old = read(file, { events: [] });
  const previous = old.events.filter(
    (e) => selected(e.courseId) || keep(e.courseId),
  );
  const events = previous.filter((e) => keep(e.courseId));
  const warnings = [],
    materialWarnings = [];
  const otherWarnings = (items) => (items ?? []).filter(([id]) => keep(id));
  save(
    registry,
    [...retained, ...courses].sort((a, b) =>
      String(a.id).localeCompare(String(b.id)),
    ),
  );
  for (const course of courses) {
    if (cmd !== "schedule")
      console.log(
        course.code,
        await materials(api, course, root, materialWarnings),
      );
    if (cmd !== "courses")
      events.push(...(await schedule(api, course, previous, warnings)));
  }
  if (cmd !== "courses") {
    const data = snapshot(events, previous);
    save(file, {
      ...data,
      checkedAt: Object.fromEntries([
        ...retained.map((c) => [c.id, lastCheck(old, c.id)]),
        ...courses.map((c) => [c.id, data.at]),
      ]),
      refreshedCourseIds: courses.map((c) => c.id),
      warnings: [...otherWarnings(old.warnings), ...warnings],
    });
    console.log(file, events.length, "events,", data.changes.length, "changes");
  }
  if (cmd !== "schedule") {
    const wf = path.join(root, "material-warnings.json");
    save(wf, [...otherWarnings(read(wf, [])), ...materialWarnings]);
  }
  warnings.push(...materialWarnings);
  if (warnings.length) {
    console.error(warnings);
    process.exitCode = 2;
  }
}
if (import.meta.main)
  run().catch((e) => {
    console.error(e.message.split("\n")[0].replace(/\?.*/, " [redacted]"));
    process.exitCode = 1;
  });
