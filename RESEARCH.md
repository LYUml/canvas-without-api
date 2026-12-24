# 方案选择

[PolyU 入口](https://www.polyu.edu.hk/iherd/news-and-events/news/2026/20260504-canvas-soft-launch/) 在未登录时跳转 /login。独立登录实测可以读取课程、作业和公告，以及按模块中公开的文件 ID 下载原件。列表权限与具体文件权限可能不同，需逐项记录。

- [canvas-file-downloader](https://github.com/benjavicente/canvas-file-downloader) 支持按收藏、模块或文件夹下载，需要 Token。借鉴多来源枚举。
- [Canvas to Obsidian](https://github.com/SixFiveMil/canvas-to-obsidian-extension) 通过已登录浏览器和本地桥接传输课程数据。借鉴会话复用，避免要求安装扩展、运行本地服务或依赖 Obsidian。
- [Canvas REST](https://developerdocs.instructure.com/services/canvas) 提供结构化 ID、分页及日期。采用 Playwright 独立登录，随后只使用请求客户端。无需个人 API Token，仍依赖学校允许会话读取 /api/v1。无法保证其他学校、MFA 期限或所有课程权限。
- 日历订阅单独使用无法覆盖文件和公告正文。网页逐页点击受主题和加载时序影响。首版优先结构化数据，未支持的内容标记待复核。

以上是文档调研，未运行第三方下载器。
