# Canvas Without API

两个面向 PolyU 的 Codex Skills，共用一个 Node.js 客户端。无需自行申请 Personal Access Token。仍使用登录会话访问 Canvas REST /api/v1。普通同步不启动浏览器。

## 快速开始

在仓库根目录使用 Node.js 24+ 和 npm。登录默认使用已安装的 Google Chrome。可用 `node cli.js login msedge` 选择 Edge，或在 `npx playwright install chromium` 后使用 `node cli.js login chromium`。

```powershell
npm ci
npm test
node cli.js demo
node cli.js login
node cli.js sync
```

## 课程范围

默认同步以 2 至 6 个学科字母和四位数字开头的课程，允许一个尾字母、学期和班别后缀。另纳入 `BE3_LAB` 和带学期班别的代码，例如 `BE3_LAB_26271_A`。跳过 ITS、HLS 和其他不符合规则的项目。仅当代码缺失或为纯数字时检查课程名开头。先读取选课列表，再对入选课程发起详情请求。旧目录保留在原处。

- `node cli.js help` 查看命令和参数。
- `node cli.js agenda` 离线输出 JSON。按香港时间列出含今天在内的七天日程、Quiz 开放时段、过去七个自然日及日期未知的通知。单独列出过期资料及来源错误。通知里的日期不自动当作截止时间。
- `node cli.js agenda BE3_LAB` 只查看实验课。每课 checkedAt 代表最近一次检查时间，null 表示未知。检查时间不保证所有来源成功，请同时查看 warnings。
- `node cli.js list` 离线预览本地课程索引。首次同步前没有索引，刷新后的索引仅保留入选课程。
- `node cli.js full` 更新课件、日程、Zoom 和 Panopto 字幕。仅需课件和日程时用 `sync`。
- `node cli.js full BSE1234` 只更新示例课号对应的课程。也可在 sync、courses、schedule、recordings、ics 后加完整课号、完整班别代码或 Canvas ID。大小写不限，重名时需指定班别或 ID。无匹配时停止。
- 单课更新保留其他入选课程的已有数据。schedule.json 的 refreshedCourseIds 标记本次更新范围。单课日历另存为 canvas-ID.ics。
- 开发时运行 `npm test`，使用临时目录与模拟数据，无需登录。

login 在独立窗口等待约五分钟，请自行完成学校 SSO 和 MFA。无需提供密码或粘贴 Cookie。已有 Chrome 标签页与这个窗口不共享登录。登录成功后可重复执行 sync，过期后再运行 login。首次实测请与 Canvas All Courses 中符合课号规则的课程对照，抽查一份讲义、一个作业和一条公告，再重复同步核对差异。

| 命令 | 行为 |
| --- | --- |
| demo | 隔离的虚构数据，无需联网 |
| courses | 当前 active 注册课程、Files、Modules 及页面、公告、作业里的 Canvas 文件链接 |
| schedule | 课程列表及日程 JSON，不下载课件 |
| sync | 同时刷新课程和日程 |
| ics | 将上次正式日程快照导出到 canvas.ics，不导入系统 |
| logout | 删除本机专用会话文件，学校端会话不受影响 |

退出码 0 表示命令完成，1 表示失败，2 表示部分来源有错误。避免同时启动多个同步进程。

## 安装 Skill

在 Windows 仓库根目录运行以下命令，仅为缺失项创建目录联接。若已有同名技能，先核对版本。重新开启 Codex 会话后可通过 `$canvas-course-sync` 和 `$canvas-schedule-sync` 调用。

```powershell
foreach ($s in Get-ChildItem skills -Directory) {
  $dest = Join-Path "$HOME/.codex/skills" $s.Name
  if (!(Test-Path $dest)) {
    New-Item -ItemType Junction -Path $dest -Target $s.FullName
  }
}
```

## 数据及隐私

Windows 使用 %LOCALAPPDATA%\CanvasWithoutApi，其他系统使用 ~/CanvasWithoutApi。demo 与 data 互相隔离。仅保存目标 Canvas 域的 Cookie。Windows 会话使用当前用户 DPAPI 加密，其他系统依赖本地文件权限。课程资料和日程为普通本地文件，请勿共享整个目录。下载内容及公告均应视为外部输入。

```text
data/
  courses.json
  schedule.json
  polyu_<code>_<id>/
    00_info/
      course.json
      sync-manifest.json
      FILE_INDEX.md
    01_lec/
    02_tut/
    03_ass/
    04_project/
    05_lab/
    06_reading/
    98_midterm/
    99_final/
```

沿用[原版 Skill](https://github.com/LYUml/canvas-course-sync) 的课程目录习惯。按需建目录，独立于作业工作区。00_info 下三个文件由程序维护，请将个人笔记另存。使用文件名和模块标题分类，SHA-256 比对内容。不同 ID 的相同内容共用文件，远端换版保留旧副本，远端消失不删除本地资料。缺少版本信息时可能重新取回。最多并发处理四份资料，本地 SHA-256 校验分块进行。下载时每份文件仍完整读入内存，未实现单文件断点续传。未覆盖页面内所有附件、录播字幕、全文语义分类或旧清单自动迁移。

## 日程语义

schedule.json 含 schema、zone、at、events、changes 和 warnings。作业和测验分别保留 due、start、end，截止和关闭时间分开。日期按 Asia/Hong_Kong 输出。公告去除 HTML 后保留正文与来源，flags 和 dateHints 仅为复核线索。未识别到关键词的公告仍保留。changes 只表示相邻两次快照的差异。来源失败时保留对应课程上次记录并标记 stale。课程从列表消失不代表任务取消。

ICS 只导出结构化截止时间和日历活动，关联作业与测验合并，跳过公告和过期缓存。截止事件从截止时刻起占一分钟，全天事件按单日处理。重复手动导入可能产生副本。默认不写入系统日历或提醒事项。本版没有 Dashboard、Bark 或定时任务。

## 验证范围

离线测试涵盖分页、登录失效、HTTP 本地回放、增量下载、文件冲突、去重、日期、公告和导出。已在 PolyU 账户上验证独立会话、课件下载和日程读取。学校可能禁用 Files 列表（403）或独立 Quiz 列表（404）。这类情况会记录在 material-warnings.json 或 schedule.json 中，返回部分完成，仍尝试模块、公告和作业等可见来源。缺少独立 Quiz 时，作业中的 quizId 仅能标识关联，无法推断时长或完整开放范围。运行 `node verify.js` 可离线核对模块文件 ID、清单路径、SHA-256 及 PDF 文件头，不验证服务器未列出的资料。详见[方案调研](RESEARCH.md)。

## 课堂录播与字幕

课程同步使用请求客户端。录播命令另用无头 Chrome 打开学校发布的 Zoom 和 Panopto 播放器，不用逐页操作桌面。先登录 Canvas 并运行一次 sync。下面的课程参数可以省略，支持按 Canvas ID 或完整课号筛选。

```powershell
node cli.js recordings
node cli.js recordings COURSE_CODE panopto
node cli.js recordings COURSE_CODE zoom
node cli.js zoom-login
node cli.js panopto-login COURSE_CODE
node catalog.js
node search.js
node search.js "assignment" COURSE_CODE
node zoom-auth.js logout
```

zoom-login 会打开 Chrome 供你完成 PolyU Zoom SSO，成功后继续扫描 Zoom。Zoom 会话和 Canvas 会话分别保存及清除。作业说明里的独立 Panopto 嵌入链接可能要求再次认证，panopto-login 在临时 Chrome 窗口使用学校 Canvas 登录选项，仅对本次运行有效。Windows 使用当前账户 DPAPI，其他系统仅依赖文件权限。学校 MFA 或录播权限仍然适用。Zoom 目录使用课程云录制列表的默认日期范围和可见翻页控件。每行优先用第一个播放项，按播放器提供的下一段按钮追踪分段（每个入口最多 30 段），另检查课件页面内的分享链接。多段独立视频、不同界面语言或平台权限可能导致遗漏。云录制列表和页面链接可能指向同一堂课，条目数不可直接当作课次数。

字幕保存在课程的 05_recording/Transcripts 下，已有 97_recording 时可沿用。INDEX.txt 提供索引，manifest.json 记录来源、首尾时间、哈希和状态。每份字幕有一份逐段 JSON 和可读 TXT，保留播放器原有文字，自动识别内容可能有误。搜索默认显示前 20 条匹配及上下文。字幕是个人学习资料，请勿公开分享。

- saved 表示读到了字幕且通过基本顺序和末尾间隔检查。无法据此确认每句话都被转写。
- partial 表示尾部空缺超过三分钟、时长未知、分段异常或未翻到底。重跑时会复查，保留旧文件。
- authentication_required、passcode_required 和 player_unavailable 分别表示需要登录、缺少课程提供的访问码或播放器不可用。no_captions 表示字幕面板未返回可用内容。
- 仅保存平台已有字幕。不下载整场录音，也不将课堂音视频发给第三方转写。Zoom 和 Panopto 已通过实际课程验证。录播不可用不代表课程没有安排。

独立 Quiz 列表不可用时，会从作业中的 quiz_id 生成带有 source=assignment 的关联测验记录，不推断时长。统计截止日期时跳过有 linked 的重复测验。课件扫描会检查可见 Pages 列表和模块中列出的页面。



## 字幕增量更新和离线检查

- `node cli.js audit [课程]` 只读检查本地清单，输出 JSON。无需登录。省略课程时检查所有入选课程。no_local_manifest 表示没有本地清单，scan 为 null 表示缺少最近扫描记录。
- `node cli.js recordings [课程]` 默认重新发现来源，核验已保存 TXT 和 JSON 的哈希及 Zoom 分段，跳过有效副本，重试缺失、损坏、部分完成和上次失败的条目。只会尝试本次能找到的入口。
- `node cli.js recheck BE3_LAB` 强制复查指定课的可见录播，包括已经保存的版本。适合老师修改了原链接下的字幕时使用。默认增量检查无法发现同一 ID 下的远端文字改动。
- 每课 Transcripts/scan.json 记录最近一次扫描的范围、完成状态、失败入口和计数。checked 为抓取尝试次数，skipped 为跳过的有效来源数。newFiles、updated、unchanged、retained、failed 分别表示新增、换版、正文不变、保留较好旧版和失败次数。completed 只表示流程走完，需同时检查 errors 和 audit 的 issues。
- 旧版保留时，lastAttempt 标记最近一次失败或质量回退。index_gaps 表示 Zoom 虚拟列表行号不连续，long_tail 表示末条字幕与时长相差至少三分钟，可能包含静音。不要把缺行数直接当成缺失句数。

## 字幕目录与去重

录播命令结束后生成 data/TRANSCRIPTS.md，可用 `node catalog.js` 离线重建。每课的 catalog.json 保留各个来源和待核对候选。目录和搜索只展示每组首选文本，保留原 TXT、分段 JSON 和来源记录。先按文件哈希检查本地内容，再在同一课程内比较规范化文字。仅同名、同日或时长相近不足以合并。

至少 30 词且规范化后完全一致的文本合并。其他情况要求至少 150 词、至少 30 个不同的共同五词片段且交集占较大集合至少 62%、最后字幕时间之比至少 88%。这是保守的启发式规则，不保证识别不同语言或差异很大的自动字幕。相似度在 12% 以上但不满足合并条件的列入 review。自动合并优先 saved，其次优先末条时间较晚、段数较多的版本。

Zoom 的 recording_missing 表示平台明确报告录制不存在。no_captions 表示在等待窗口内未显示可读字幕。对按滚动加载的字幕，检查行号连续性并把无时间戳的续行附到上一个时间点。不同平台的时长和时间戳可能存在偏差。
