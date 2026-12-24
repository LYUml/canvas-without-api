# 方案选择

[PolyU 入口](https://www.polyu.edu.hk/iherd/news-and-events/news/2026/20260504-canvas-soft-launch/) 在未登录时跳转 /login。独立登录实测可以读取课程、作业和公告，以及按模块中公开的文件 ID 下载原件。列表权限与具体文件权限可能不同，需逐项记录。

- [canvas-file-downloader](https://github.com/benjavicente/canvas-file-downloader) 支持按收藏、模块或文件夹下载，需要 Token。借鉴多来源枚举。
- [Canvas to Obsidian](https://github.com/SixFiveMil/canvas-to-obsidian-extension) 通过已登录浏览器和本地桥接传输课程数据。借鉴会话复用，避免要求安装扩展、运行本地服务或依赖 Obsidian。
- [Canvas REST](https://developerdocs.instructure.com/services/canvas) 提供结构化 ID、分页及日期。采用 Playwright 独立登录，随后只使用请求客户端。无需个人 API Token，仍依赖学校允许会话读取 /api/v1。无法保证其他学校、MFA 期限或所有课程权限。
- 日历订阅单独使用无法覆盖文件和公告正文。网页逐页点击受主题和加载时序影响。首版优先结构化数据，未支持的内容标记待复核。

以上是文档调研，未运行第三方下载器。

## 录播参考

[原版字幕规范](https://github.com/LYUml/canvas-course-sync/blob/main/references/transcripts.md) 要求按来源留下字幕和时间戳。[Panopto Transcript Downloader](https://github.com/evccedtech/panopto-transcript-downloader) 和 [vtt-to-script](https://github.com/incharge/vtt-to-script) 展示了字幕导出与纯文本整理方式。本项目以学生播放器中可读的字幕为准，分别存储文本与分段数据。课程目录使用平台提供的有效跳转链接，清单只保存不含临时凭据的稳定链接。Zoom 的 LTI 课程列表与录播播放页可能要求不同的登录状态。



[Zoom_transcript_HTML_to_vtt](https://github.com/hg-hg/Zoom_transcript_HTML_to_vtt) 从保存的 Zoom 页面提取时间和文本。此处实测同时存在带逐行可访问标签和虚拟滚动两种布局，静态 HTML 不足以覆盖后者。项目通过已授权播放页分段读取，保留来源信息，将跨平台去重放在本地目录和搜索阶段。
