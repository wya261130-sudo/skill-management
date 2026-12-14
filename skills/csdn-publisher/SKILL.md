---
name: csdn-publisher
description: >-
  End-to-end workflow for preparing, sanitizing, uploading, editing, illustrating,
  and publishing Markdown technical articles to CSDN via the browser subagent.
  Use this skill whenever the user asks to upload a Markdown file to CSDN drafts,
  edit an existing CSDN article, insert images or covers, configure tags/summary/columns,
  or publish articles on CSDN.
---

# CSDN 技术文章对接与发布工作流（CSDN Publisher）

本 Skill 封装了与 CSDN Markdown 编辑器（`editor.csdn.net`）及创作中心（`mp.csdn.net`）对接的标准操作流程、安全底线与实测避坑经验，供 Agent 在后续所有 CSDN 发文任务中稳定复用。

---

## 一、安全底线与强约束（必须遵守）

1. **默认仅保存草稿，严禁越权发布**：
   - 除非用户在当前指令中明确要求“正式发布 / 公开发布”，否则一律只点击「保存草稿」或弹窗中的「保存为草稿」，绝不代为点击最终「发布文章」。
2. **上传前必做脱敏检查**：
   - 核验文稿中不含真实公司内部业务名、真实内网/公网 IP、账号密码、BotID/Secret/Token、API Key 或个人隐私信息；若发现疑似未脱敏内容，先暂停并向用户确认。
3. **严禁绕过平台登录、验证码或付费限制**：
   - 遇到登录态失效、滑块/验证码、每日发文上限或会员开通弹窗时，立即停止对应提交，绝不尝试绕过或代点支付；先确保已填写的元数据通过「保存为草稿」妥善留存，再如实汇报用户。

---

## 二、标准作业流程（SOP）

### Step 1：本地文稿预处理与沙箱文件准备（Staging）

1. **分离标题与正文（去重 H1）**：
   - CSDN Markdown 编辑器有独立的顶部标题输入框。
   - 从本地 `.md` 提取首行 `# 标题` 填入标题栏，**将去除首行 H1 及紧随空行后的正文**另存为临时上传文件，避免正文出现双标题。
2. **准备 `browser_sandbox` 文件**：
   - 按 `browser` subagent 沙箱规则，将需要导入的 `.md` 和需上传的图片复制到当前会话 `<Artifact Directory Path>/browser_sandbox/`：
     - 供文件上传控件（`setInputFiles` / `fileChooser`）使用的文件：放入 `browser_sandbox/uploads/<single_filename>`（传递单段文件名）。
     - 供 `browser` subagent 通过 `read_file` 兜底读取的正文文本：放入 `browser_sandbox/references/<single_filename>`（传递完整绝对路径）。
3. **跨域名清空陷阱（极重要）**：
   - `browser_sandbox/uploads/` 会在跨域名导航（如 `editor.csdn.net` → `mp.csdn.net`）或 subagent turn 结束时自动清空。
   - **对策**：连续发布或处理多篇文章时，**按篇分轮执行**，每一轮给 `browser` subagent 发指令前，重新将本篇所需的封面图/配图拷贝到 `browser_sandbox/uploads/`。

---

### Step 2：调用 `browser` Subagent 操作 CSDN 编辑器

- 默认传 `Model: "flash"` 启动 `browser` subagent；同一会话连续操作多篇 CSDN 文章时，通过 `send_message` **复用同一个空闲的 `browser` subagent**（不要 kill 或重复新建）。
- **常用入口 URL**：
  - 新建文章：`https://editor.csdn.net/md/`
  - 编辑已有草稿/已发布文章：`https://editor.csdn.net/md?articleId=<articleId>`

#### 编辑器实操避坑清单
1. **初次进入新建页弹窗**：常自动弹出「插入模版(MarkDown)」弹窗，需先关闭再导入内容。
2. **导入 `.md` 覆盖标题陷阱**：使用工具栏「更多 -> 导入」上传 `.md` 文件后，CSDN 会自动把顶部标题栏覆盖为文件名（例如 `article_body`）。**导入完成后必须重新回填完整文章标题**，并核验字数统计（上限 100 字）与正文首尾完整性。
3. **正文配图上传与替换**：
   - 使用工具栏「图片」按钮上传 `uploads/` 中的配图，获取 CSDN CDN 链接（形如 `https://i-blog.csdnimg.cn/direct/xxxx.jpeg#pic_center`）。
   - 对于复杂 Mermaid 架构图，建议用 `image-generator` 生成浅色白皮书风高清架构图（生成后必须先用 `read_file` 逐字核验无中文错别字/乱码），上传后替换原 Mermaid 代码块，移动端与 PC 端展示效果更佳。
4. **先存草稿再打开发布弹窗**：正文修改核对右侧预览无误后，先点一次「保存草稿」，防止后续操作丢失正文改动。

---

### Step 3：发布弹窗元数据配置规范

点击底部红色「发布文章」打开发布设置弹窗，依次核对：

| 配置项 | 实操规范与避坑要点 |
| :--- | :--- |
| **文章标签（3~5 个）** | **博客等级未满三级时，CSDN 禁止创建自定义标签**。若理想词条（如 `AI Agent`、`AIOps`、`自动化运维`）不在系统候选池中，直接从候选池选取最贴近的高热标签配齐 5 个（如 `python`、`企业微信`、`运维`、`linux`、`aigc`、`人工智能`）。 |
| **添加封面** | 选用「单图」模式，上传 16:9 横版系列封面图（用 `image-generator` 生成并经 `read_file` 视觉核验无乱码）；弹出裁剪框时尽量保留完整 16:9 画面后确认。 |
| **文章摘要** | 严格控制在 **256 字以内**（建议 160~230 字），直击痛点、核心架构/步骤与脱敏开源亮点。 |
| **分类专栏** | 系列文章优先在弹窗内新建或勾选同一个专栏（如 `AI Agent 工程化实战`），形成站内合集导流。 |
| **文章类型 / 可见范围** | 默认选 `原创` + `全部可见`（除非用户另有要求）。 |

---

### Step 4：提交保存、每日限额应对与核验

1. **仅保存草稿模式**：
   - 在发布弹窗中点击「**保存为草稿**」（可同时把封面、标签、摘要、专栏一并存入草稿），确认 `saveArticle` 返回 HTTP 200 且提示「已成功保存至草稿箱」。
2. **正式公开发布模式**：
   - 点击弹窗底部「发布文章」，成功后会跳转至 `https://mp.csdn.net/mp_blog/creation/success/<articleId>` 并显示「发布成功！正在审核中」；公开阅读链接格式为 `https://blog.csdn.net/<username>/article/details/<articleId>`。
3. **每日发文限额与定时发布实测坑**：
   - **日限额拦截**：普通/低等级账号每日公开发文上限通常为 **1 篇**，超限时 `POST .../v3/mdeditor/saveArticle` 返回 HTTP 400（`code: 400300011`，`今天发表文章数量已达到限制的1篇`）。
   - **定时发布同样受当日限额限制**：当日已发满 1 篇后，点击「定时发布」预约次日时间仍会返回 HTTP 400（`code: 400300012`）并弹出墨衍会员开通窗。
   - **标准兜底动作**：立刻关闭会员弹窗 → 点击「**保存为草稿**」完整保住已配置的封面、标签、摘要与专栏 → 告知用户次日额度刷新后一键发布，或提醒用户可使用 `/schedule` 预约次日自动执行。
   - **修改已发布文章不占额度**：对已发布文章再次打开 `https://editor.csdn.net/md?articleId=<id>` 修改正文（如补充 GitHub 仓库链接或回填互推链接）后直接点「发布文章」更新，**不会触发每日新发限额**。
4. **最终核验（必做）**：
   - 每次 `browser` subagent 返回后，必须核对系统 `BROWSER_HOST_FACTS` 中的 `visited_origins` 与 `latest_screenshot`，并用 `read_file` 查看最终截图，确认标题、保存/发布提示、元数据无误后再向用户汇报。

---

## 三、系列文章推荐运营策略

- **视觉统一**：同系列文章使用 `image-generator` 生成配色呼应、排版统一的 16:9 封面图（如教程偏蓝青实操感、复盘偏深蓝金架构感）。
- **错峰发布 + 双向互链**：
  1. 先发布故事性/干货复盘向文章，拿到公开 URL；
  2. 隔日发布实操教程向文章，在开头「延伸阅读」挂载第一篇真实公开链接；
  3. 若项目已开源，将 GitHub 仓库链接与 `git clone` 命令同步放在两篇文章的开头摘要下方与文末，并保持本地 `.md` 与 CSDN 线上内容一致。
