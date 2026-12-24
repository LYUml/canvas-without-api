import { issue } from "./client.js";
import { parseFragment } from "parse5";
import { DateTime } from "luxon";
import ical from "ical-generator";
import { origin } from "./client.js";
const zone = "Asia/Hong_Kong";
function body(html) {
  function walk(node) {
    if (["script", "style"].includes(node.nodeName)) return "";
    return node.value ?? (node.childNodes || []).map(walk).join(" ");
  }
  return walk(parseFragment(html || ""))
    .replace(/\s+/g, " ")
    .trim();
}
function local(s) {
  if (!s) return null;
  const d = DateTime.fromISO(s, { zone });
  if (!d.isValid) throw Error("Invalid date");
  return d.toISO();
}
export async function schedule(api, c, previous, warnings) {
  const base = "courses/" + c.id + "/";
  const events = [];
  const routes = {
    assignment: base + "assignments?include[]=submission",
    quiz: base + "quizzes",
    calendar:
      "calendar_events?type=event&context_codes[]=course_" +
      c.id +
      "&all_events=true",
    notice: base + "discussion_topics?only_announcements=true",
  };
  for (const [kind, route] of Object.entries(routes)) {
    try {
      const batch = (await api.list(route)).map((x) => {
        const e = {
          id: [c.id, kind, x.id].join(":"),
          course: c.code,
          courseId: c.id,
          kind,
          title: x.name || x.title,
          url: (x.html_url || origin + "/" + base).split("?")[0],
          updated: local(x.updated_at),
          due: local(x.due_at),
          start: local(x.start_at || x.unlock_at),
          end: local(x.end_at || x.lock_at),
        };
        if (kind === "assignment") {
          e.submission = x.submission?.workflow_state || null;
          if (x.quiz_id) {
            e.quizId = x.quiz_id;
            e.allowedAttempts = x.allowed_attempts;
            e.locked = x.locked_for_user;
          }
          if (x.description) e.description = body(x.description);
        }
        if (kind === "quiz") {
          e.assignment = x.assignment_id;
          e.minutes = x.time_limit;
        }
        if (kind === "calendar") {
          e.place = x.location_name;
          e.allDay = x.all_day;
          e.date = x.all_day_date;
        }
        if (kind === "notice") {
          e.posted = local(x.posted_at);
          e.text = body(x.message);
          const s = e.title + " " + e.text;
          e.dateHints = [
            ...new Set(
              s.match(
                /\b\d{4}-\d\d-\d\d\b|\d{1,2}月\d{1,2}[日号號]?|\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b|\b\d{1,2}(?:st|nd|rd|th)?\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*(?:,?\s+\d{4})?|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}(?:,?\s+\d{4})?|\bnext (?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|下[週周][一二三四五六日]|\b\d{1,2}:\d{2}(?:\s*[ap]m)?/gi,
              ) || [],
            ),
          ];
          e.flags = Object.entries({
            cancel: /cancel|no (?:class|lecture|tutorial)|停[課课]|取消/i,
            change:
              /postpon|extend|extension|reschedul|moved|change|延期|改期|调课|調課/i,
            deadline: /due|deadline|截止/i,
            assessment: /quiz|exam|test|测验|考试/i,
            location: /room|venue|教室/i,
          })
            .filter(([, re]) => re.test(s))
            .map(([k]) => k);
          e.review = true;
        }
        return e;
      });
      events.push(...batch);
    } catch (e) {
      warnings.push([c.id, kind, issue(e)]);
      events.push(
        ...previous
          .filter((x) => x.courseId === c.id && x.kind === kind)
          .map((x) => ({ ...x, stale: true })),
      );
    }
  }
  for (const a of events.filter(
    (x) => x.kind === "assignment" && x.quizId && !x.stale,
  )) {
    const id = c.id + ":quiz:" + a.quizId;
    const existing = events.find((x) => x.id === id);
    if (existing && !existing.stale) continue;
    const entry = {
      id,
      course: c.code,
      courseId: c.id,
      kind: "quiz",
      title: a.title,
      url: a.url,
      start: a.start,
      end: a.end,
      due: a.due,
      assignment: Number(a.id.split(":").pop()),
      source: "assignment",
      allowedAttempts: a.allowedAttempts,
      locked: a.locked,
      minutes: null,
    };
    if (existing) events.splice(events.indexOf(existing), 1, entry);
    else events.push(entry);
  }
  for (const q of events.filter((x) => x.kind === "quiz" && x.assignment)) {
    const a = events.find((x) => x.id === c.id + ":assignment:" + q.assignment);
    if (a && !a.stale) {
      a.quiz = q.id;
      q.linked = a.id;
    }
  }
  return events;
}
export function snapshot(events, previous) {
  const changes = [];
  const old = new Map(previous.map((e) => [e.id, e]));
  for (const e of events) {
    const p = old.get(e.id);
    old.delete(e.id);
    if (e.stale) continue;
    if (!p) changes.push({ id: e.id, type: "new" });
    else
      for (const k of [
        "due",
        "start",
        "end",
        "place",
        "text",
        "submission",
        "title",
        "date",
        "minutes",
      ]) {
        if (p[k] !== e[k])
          changes.push({ id: e.id, type: k, from: p[k], to: e[k] });
      }
  }
  for (const e of old.values())
    changes.push({ id: e.id, type: "no_longer_listed", title: e.title });
  return {
    schema: 1,
    zone,
    at: new Date().toISOString(),
    events: [...events].sort(
      (a, b) =>
        (a.due || a.start || a.posted || "z").localeCompare(
          b.due || b.start || b.posted || "z",
        ) || String(a.id).localeCompare(String(b.id)),
    ),
    changes,
  };
}
export function exportCalendar(events) {
  const cal = ical({ name: "Canvas" });
  for (const e of events) {
    if (e.stale || e.kind === "notice") continue;
    const linked = e.linked && events.find((a) => a.id === e.linked);
    if (linked?.due) continue;
    const when = e.kind === "calendar" ? e.start : e.due;
    if (!when) continue;
    const allDay = !!(e.allDay && e.date);
    const start = new Date(allDay ? e.date : when);
    const end =
      e.kind === "calendar" && e.end && !allDay
        ? new Date(e.end)
        : new Date(+start + (allDay ? 86400000 : 60000));
    cal.createEvent({
      id: e.id + "@canvas.polyu.edu.hk",
      summary: e.course + " · " + e.title,
      start,
      end,
      allDay,
      url: e.url,
      location: e.place,
    });
  }
  return cal.toString();
}
