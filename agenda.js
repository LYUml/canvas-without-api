import { DateTime } from "luxon";
import { inScope, subject } from "./scope.js";
const zone = "Asia/Hong_Kong";
export function lastCheck(data, id) {
  return (
    data.checkedAt?.[id] ??
    (data.refreshedCourseIds?.some((x) => String(x) === String(id))
      ? data.at
      : null)
  );
}
export function agenda(data, courses, now = DateTime.now()) {
  const today = now.setZone(zone).startOf("day");
  const until = today.plus({ days: 7 });
  const allowed = inScope(courses);
  const events = data.events.filter((e) => allowed(e.courseId));
  const byId = new Map(events.map((e) => [e.id, e]));
  const upcoming = [],
    notices = [],
    stale = [],
    quizWindows = [];
  for (const e of events) {
    if (e.stale) {
      stale.push(e);
      continue;
    }
    if (e.kind === "notice") {
      const posted = DateTime.fromISO(e.posted || "", { zone });
      if (
        !posted.isValid ||
        (posted >= today.minus({ days: 6 }) && posted <= now)
      )
        notices.push(e);
      continue;
    }
    const linked = byId.get(e.linked);
    if (e.kind === "quiz" && (e.start || e.end)) {
      const opens = e.start ? DateTime.fromISO(e.start, { zone }) : null;
      const closes = e.end ? DateTime.fromISO(e.end, { zone }) : null;
      if (
        (opens && opens >= today && opens < until) ||
        (closes && closes >= today && closes < until) ||
        (opens && opens <= now && closes && closes > now)
      )
        quizWindows.push(e);
    }
    if (linked?.due && !linked.stale) continue;
    const date =
      e.kind === "calendar" ? (e.allDay && e.date) || e.start : e.due;
    if (!date) continue;
    const time = DateTime.fromISO(date, { zone });
    if (!time.isValid || time < today || time >= until) continue;
    upcoming.push({ ...e, when: time.toISO() });
  }
  return {
    zone,
    from: today.toISODate(),
    through: until.minus({ days: 1 }).toISODate(),
    courses: courses.map((c) => ({
      subject: subject(c),
      id: c.id,
      checkedAt: lastCheck(data, c.id),
    })),
    warnings: (data.warnings ?? []).filter(([id]) => allowed(id)),
    quizWindows,
    upcoming: upcoming.sort((a, b) => a.when.localeCompare(b.when)),
    notices: notices.sort((a, b) =>
      (b.posted ?? "").localeCompare(a.posted ?? ""),
    ),
    stale,
  };
}
