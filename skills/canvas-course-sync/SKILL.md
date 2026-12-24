---
name: canvas-course-sync
description: Sync Zoom and Panopto lecture transcripts, search 录播字幕 and sync PolyU Canvas courses, modules and files into numbered local folders. Use for 同步 Canvas、下载课件、更新课程资料。
---

Resolve this skill's physical directory (follow junctions) and go up two levels to the repository containing cli.js. On Windows the default checkout is D:\Projects\canvas-without-api. Run `node cli.js COMMAND` there. If dependencies are missing, run `npm ci` first.

Use `courses` for materials alone and `sync` for a general Canvas refresh including schedule. Report per-course counts, modified local copies and source errors. Read courses.json and 00_info/sync-manifest.json for source IDs. After full downloads run `node verify.js`. Report source coverage separately from local integrity. Check material-warnings.json for unavailable listings and failed items. Never remove missing files, overwrite coursework or run downloaded content.

The default data directory is %LOCALAPPDATA%\CanvasWithoutApi\data on Windows or ~/CanvasWithoutApi/data elsewhere. Exit 2 means partial results. Report affected sources. On missing or expired login, run `node cli.js login` with the user present for SSO and retry once. Never request credentials, print session data, or publish personal files. No UI automation is needed for routine sync.

For lecture recordings, Zoom, Panopto, 课堂录音, 录播, 字幕 or 老师上课说了什么, check local coverage with `node search.js`. Run `node cli.js recordings` for a full recording refresh or append a course code to limit scope. Include this step on full Canvas refreshes unless the user asks only for files or schedules. For a specific question use `node search.js "phrase" COURSE_CODE` and read the matching local transcript. Cite the recording and timestamp. Distinguish ASR errors and lecture statements from official deadlines. Report missing and partial sources. If Zoom playback requests sign-in, run `node cli.js zoom-login` with the user present. Never share access codes or signed links.



Review data/TRANSCRIPTS.md and the course catalog.json for cross-platform duplicates. Use node catalog.js to rebuild locally. Preserve both source records. Do not combine meetings by title or date alone. Inspect partial captures and missingIndices before treating an absence as evidence. If a published standalone Panopto embed requests separate SSO use node cli.js panopto-login COURSE_CODE when the user is available. Never start a quiz to obtain a recording.
