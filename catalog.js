import { cached } from "./scope.js";
import path from "node:path";
import fs from "node:fs";
import { home, save } from "./client.js";
import { read } from "./courses.js";
import { digest, seconds } from "./captions.js";

function features(rows) {
  const text = rows
    .map((r) => r.text.replace(/^[^:：]{1,45}[:：]\s+/, ""))
    .join(" ")
    .normalize("NFKC")
    .toLowerCase();
  const tokens = text.match(/[\p{Script=Han}]|[\p{L}\p{N}]+/gu) || [];
  const grams = new Set();
  for (let i = 0; i < tokens.length - 4; i++)
    grams.add(tokens.slice(i, i + 5).join(" "));
  return {
    key: digest(tokens.join(" ")),
    len: tokens.length,
    grams,
    end: seconds(rows.at(-1)?.time || "0"),
  };
}
function compare(a, b) {
  if (a.key === b.key && a.len >= 30) return { match: true, score: 1 };
  if (Math.min(a.len, b.len) < 150) return { match: false, score: 0 };
  const small = a.grams.size < b.grams.size ? a : b,
    large = small === a ? b : a;
  let common = 0;
  for (const g of small.grams) if (large.grams.has(g)) common++;
  const score = common / Math.max(1, large.grams.size);
  const ratio = Math.min(a.end, b.end) / Math.max(1, a.end, b.end);
  return { match: score >= 0.62 && ratio >= 0.88, score };
}
export function groupTranscripts(records) {
  const groups = [],
    review = [];
  records.sort(
    (a, b) =>
      Number(b.status === "saved") - Number(a.status === "saved") ||
      b.rows.length - a.rows.length ||
      a.id.localeCompare(b.id),
  );
  for (const { rows, ...item } of records) {
    const f = features(rows);
    const best = groups
      .map((g) => ({ g, ...compare(g.f, f) }))
      .sort((a, b) => b.score - a.score)[0];
    if (best?.match) best.g.sources.push({ ...item, similarity: best.score });
    else {
      if (best?.score >= 0.12)
        review.push([best.g.primary.id, item.id, best.score]);
      groups.push({ primary: item, sources: [item], f });
    }
  }
  return {
    groups: groups.map(({ primary, sources }) => ({ primary, sources })),
    review,
  };
}
export function catalog(dir) {
  const records = [],
    unresolved = [];
  for (const x of Object.values(read(path.join(dir, "manifest.json"), {}))) {
    const { id, title, platform, source, file, status, date, count, last } = x;
    const item = {
      id,
      title,
      platform,
      source,
      file,
      status,
      date,
      count,
      last,
    };
    if (!file || !x.raw) {
      unresolved.push(item);
      continue;
    }
    if (
      [
        [file, x.hash],
        [x.raw, x.rawHash],
      ].some(
        ([n, h]) =>
          path.basename(n) !== n ||
          !fs.existsSync(path.join(dir, n)) ||
          digest(fs.readFileSync(path.join(dir, n))) !== h,
      )
    ) {
      unresolved.push({ ...item, status: "modified_or_missing" });
      continue;
    }
    records.push({ ...item, rows: read(path.join(dir, x.raw)) });
  }
  return { ...groupTranscripts(records), unresolved };
}
export function buildCatalog(root) {
  const lines = [
    "# 课堂字幕",
    "",
    "按课程和字幕内容去重。点击录播标题查看带时间戳的课堂原文。“需复核”表示字幕有缺行、时间差或其他不完整迹象。",
    "",
  ];
  const report = {};
  const summary = [
    "| 课程 | 通过检查 | 待复核 | 未取得 |",
    "| --- | ---: | ---: | ---: |",
  ];

  for (const course of cached(root)) {
    const name = fs
      .readdirSync(root)
      .find((n) => n.startsWith("polyu_") && n.endsWith("_" + course.id));
    if (!name) continue;
    const rec =
      ["05_recording", "97_recording"].find((n) =>
        fs.existsSync(path.join(root, name, n, "Transcripts")),
      ) || "05_recording";
    const relative = [name, rec, "Transcripts"];
    const dir = path.join(root, ...relative);
    const data = catalog(dir);
    const total = data.groups.reduce((a, g) => a + g.sources.length, 0);
    const cross = data.groups.filter(
      (g) => new Set(g.sources.map((s) => s.platform)).size > 1,
    ).length;
    report[course.code] = {
      sources: total,
      unique: data.groups.length,
      cross,
      review: data.review.length,
      unresolved: data.unresolved.length,
    };
    const ok = data.groups.filter((g) => g.primary.status === "saved").length;
    summary.push(
      "| " +
        course.code +
        " | " +
        ok +
        " | " +
        (data.groups.length - ok) +
        " | " +
        data.unresolved.length +
        " |",
    );
    if (fs.existsSync(dir)) save(path.join(dir, "catalog.json"), data);
    lines.push(
      "## " + course.code,
      "",
      data.groups.length +
        " 份字幕 · " +
        (total - data.groups.length) +
        " 份重复 · " +
        data.unresolved.length +
        " 个未取得字幕的条目",
      "",
    );
    for (const { primary: x, sources } of data.groups.sort((a, b) =>
      (a.primary.date || a.primary.title).localeCompare(
        b.primary.date || b.primary.title,
        "zh-HK",
        { numeric: true },
      ),
    )) {
      const title = [x.date, x.title]
        .filter(Boolean)
        .join(" · ")
        .replace(/\s*\(?\[redacted\]\)?/gi, "")
        .replace(/[\[\]\r\n<>]/g, " ");
      lines.push(
        "- [" +
          title +
          "](" +
          [...relative, x.file].map(encodeURIComponent).join("/") +
          ") · " +
          [...new Set(sources.map((s) => s.platform))].join(" / ") +
          " · " +
          x.count +
          " 段 · " +
          (x.status === "saved"
            ? "通过检查"
            : x.status === "partial"
              ? "需复核"
              : x.status),
      );
    }
    if (data.unresolved.length) {
      const reason = {
        recording_missing: "平台提示录制不存在",
        authentication_required: "需单独登录",
        no_captions: "未显示字幕",
        player_unavailable: "播放器不可用",
        passcode_required: "需要访问码",
        modified_or_missing: "本地文件变动",
      };
      lines.push("", "### 待核对的录播", "");
      for (const x of data.unresolved) {
        const title = [x.date, x.title]
          .filter(Boolean)
          .join(" · ")
          .replace(/\s*\(?\[redacted\]\)?/gi, "")
          .replace(/[\[\]\r\n<>]/g, " ");
        lines.push(
          "- " +
            x.platform +
            " · " +
            title +
            " · " +
            (reason[x.status] || x.status),
        );
      }
    }
    if (!total && !data.unresolved.length) lines.push("检查的来源未发现录播。");
    lines.push("");
  }
  lines.splice(4, 0, ...summary, "");
  fs.writeFileSync(path.join(root, "TRANSCRIPTS.md"), lines.join("\n"));
  return report;
}
if (import.meta.main) console.table(buildCatalog(path.join(home, "data")));
