---
name: canvas-course-sync
description: Sync PolyU Canvas courses, modules and files into numbered local folders. Use for 同步 Canvas、下载课件、更新课程资料。
---

Resolve this skill's physical directory (follow junctions) and go up two levels to the repository containing cli.js. On Windows the default checkout is D:\Projects\canvas-without-api. Run `node cli.js COMMAND` there. If dependencies are missing, run `npm ci` first.

Use `courses` for materials alone and `sync` for a general Canvas refresh including schedule. Report per-course counts, modified local copies and source errors. Read courses.json and 00_info/sync-manifest.json for source IDs. After full downloads run `node verify.js`. Report source coverage separately from local integrity. Check material-warnings.json for unavailable listings and failed items. Never remove missing files, overwrite coursework or run downloaded content.

The default data directory is %LOCALAPPDATA%\CanvasWithoutApi\data on Windows or ~/CanvasWithoutApi/data elsewhere. Exit 2 means partial results. Report affected sources. On missing or expired login, run `node cli.js login` with the user present for SSO and retry once. Never request credentials, print session data, or publish personal files. No UI automation is needed for routine sync.
