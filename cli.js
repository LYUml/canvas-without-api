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
  if (cmd === "panopto-login") {
    const { runRecordings } = await import("./recordings.js");
    return runRecordings(process.argv[3], "panopto", true);
  }
  if (cmd === "recordings") {
    const { runRecordings } = await import("./recordings.js");
    return runRecordings(process.argv[3], process.argv[4]);
  }
  if (cmd === "zoom-login") {
    const { zoomLogin } = await import("./zoom-auth.js");
    await zoomLogin();
    const { runRecordings } = await import("./recordings.js");
    return runRecordings(process.argv[3], "zoom");
  }
  if (cmd === "login") return login(process.argv[3]);
  if (cmd === "logout") return fs.rmSync(session, { force: true });
  const root = path.resolve(home, cmd === "demo" ? "demo" : "data");
  const file = path.join(root, "schedule.json");
  if (cmd === "ics") {
    const target = path.join(root, "canvas.ics");
    fs.writeFileSync(target, exportCalendar(read(file).events));
    console.log(target);
    return;
  }
  if (!["demo", "sync", "courses", "schedule"].includes(cmd))
    throw Error(
      "Usage: node cli.js login|zoom-login|recordings|sync|courses|schedule|ics|logout|demo",
    );
  const ctx = cmd === "demo" ? null : await connect();
  try {
    const api = ctx ? client(ctx) : demo;
    const courses = (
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
    if (!courses.length)
      throw Error("No active courses, previous snapshot retained");
    if (ctx) await remember(ctx);
    const warnings = [];
    const previous = read(file, { events: [] }).events;
    const events = [],
      materialWarnings = [];
    save(path.join(root, "courses.json"), courses);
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
      save(file, { ...data, warnings });
      console.log(
        file,
        events.length,
        "events,",
        data.changes.length,
        "changes",
      );
    }
    if (materialWarnings.length)
      save(path.join(root, "material-warnings.json"), materialWarnings);
    else if (cmd !== "schedule")
      save(path.join(root, "material-warnings.json"), []);
    warnings.push(...materialWarnings);
    if (warnings.length) {
      console.error(warnings);
      process.exitCode = 2;
    }
  } finally {
    await ctx?.dispose();
  }
}
run().catch((e) => {
  console.error(e.message.split("\n")[0].replace(/\?.*/, " [redacted]"));
  process.exitCode = 1;
});
