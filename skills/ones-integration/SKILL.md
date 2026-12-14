---
name: ones-integration
description: >-
  End-to-end integration workflow and zero-dependency client toolkit for ONES
  (private-deployed or cloud) workspaces. Use this skill whenever the user asks
  to connect to ONES APIs, parse ONES filter view URLs, convert user_filter_views
  conditions into GraphQL queries, aggregate workload/overdue/unscheduled metrics
  by assignee, enrich custom fields and task discussions, push ONES reports to
  WeCom, or safely write back task schedules (planStartDate/planEndDate).
---

# ONES 业务对接与视图数据工程工作流（ONES Integration）

本 Skill 沉淀了对接 ONES（私有化部署及云端版）项目协同系统的完整工程规范、接口转换协议与实测避坑经验，覆盖 **链接解析 → 登录鉴权与团队识别 → 网页端筛选器视图自动转换 GraphQL → 两段式工单/自定义字段/评论拉取 → 人员汇总与排期明细格式化 → 排期安全回写** 全链路。

---

## 一、安全底线与强约束（必须遵守）

1. **凭据隔离与严格脱敏**：
   - 严禁在源码、配置文件模板或文档中硬编码真实的 `ONES_BASE_URL`、账号密码、`TeamUUID`、`ViewUUID` 或 `Ones-Auth-Token`。
   - 统一通过环境变量或受 `.gitignore` 保护的本地 `.env` 加载凭据；生成开源代码或对外文档前必须扫描确认零内部域名与敏感标识残留。
2. **默认只读，回写必做 `--dry-run` 预演**：
   - 视图拉取、单据查询、统计报表等操作保持纯只读。
   - 涉及修改单据（如回写计划开始/结束时间 `tasks/update3`、状态流转 `new_transit`）时，**必须先执行 `--dry-run`** 输出目标单号、当前值与拟写入值，经用户明确确认后再携带 `--apply` 执行真实写入。
3. **两段式限流保护，禁止全量暴力并发**：
   - 大视图分析场景必须采用「**Stage 1 轻量 GraphQL 列表拉取与过滤 → Stage 2 仅对命中目标单并发（≤ 5）拉取详情 `/info` 与评论 `/messages`**」，严禁对数百张工单无差别全量并发请求单据详情接口，防止压垮私有化 ONES 实例。

---

## 二、标准对接流程（5 步 SOP）

### Step 1：URL 智能解析、登录鉴权与 `TeamUUID` 自动识别

1. **兼容任意 ONES 页面链接提取上下文**：
   - 用户常直接粘贴浏览器地址（如 `https://ones.example.com:8443/project/#/workspace/team/<TeamUUID>/filter/view/<ViewUUID>`）。
   - 先用正则 `^(https?://[^/?#]+)` 提取 `BaseUrl`，再用 `/team/([^/?#]+)` 与 `/filter/view/([^/?#]+)` 自动提取 `TeamUUID` 和 `ViewUUID`。
2. **会话登录与团队自动兜底**：
   - 调用 `POST /project/api/project/auth/login`（JSON Body: `{ email, password }`）。
   - 响应体取 `user = data.user ?? data`，提取 `user.uuid` 与 `user.token`，后续所有请求携带请求头：
     - `Ones-User-Id: <user.uuid>`
     - `Ones-Auth-Token: <user.token>`
   - **关键细节**：若用户仅提供了 `BaseUrl` 而未提供 `TeamUUID`，必须**先完成登录**，从响应的 `(user.teams ?? data.teams)[0].uuid` 自动补齐 `TeamUUID`，再拼接 `/project/api/project/team/{TeamUUID}/...` 路径（避免在登录前拼出 `/team//...` 空路径）；遇到 HTTP `401` 时清空缓存 Token 自动重登重试一次。

---

### Step 2：同步网页端个人筛选器视图（`user_filter_views` → GraphQL）

直接同步用户在 ONES 网页端配好的筛选器视图，避免在代码里写死查询条件：

1. **读取视图定义**：`GET /project/api/project/team/{teamUUID}/user_filter_views`，在 `views[]` 中按 `uuid`（或名称）匹配目标视图。
2. **未保存筛选条件拦截**：
   - 用户在 ONES 网页上临时勾选了筛选器但**未点击右上角「保存」**时，`view.condition.condition_groups` 为空。此时必须明确提示用户先在 ONES 网页保存视图，切勿无条件拉取全库工单。
3. **`condition_groups` 转 GraphQL `filterGroup` 关键规则**（完整映射表见 [api-and-graphql-spec.md](./references/api-and-graphql-spec.md)）：
   - **组间或、组内与**：`condition_groups` 外层数组对应 GraphQL `filterGroup: [Filter]`（OR 关系），内层数组合并为单个 `Filter` 对象（AND 关系）。
   - **字段名映射**：去掉 `field_values.` 前缀后，`field001`~`field033` 需映射为语义名（如 `field001 → name`、`field004 → assign`、`field005 → status`、`field007 → issueType`、`field024 → statusCategory`、`field027 → planStartDate`、`field028 → planEndDate`）；其余 `fieldNNN` 保持原名；8 位随机自定义字段 UUID 必须加下划线前缀 `_${uuid}`。
   - **动态变量替换**：若条件值包含 `"$currentUser"`，需递归替换为当前登录账号的 `userUUID`。
   - **排序容错降级**：将 `view.sort` 转换为 `orderBy`；若视图按某些特殊自定义字段排序导致 GraphQL 返回 HTTP 400（`failed to find field`），自动捕获并降级为 `{ createTime: "DESC" }` 重试。

---

### Step 3：两段式工作项拉取与自定义字段 / 评论富化

1. **Stage 1（轻量列表拉取）**：
   - 调用 `POST /project/api/project/team/{teamUUID}/items/graphql`，查询 `tasks(filterGroup: $filterGroup, orderBy: $orderBy, limit: $limit)`。
   - 若需在列表阶段一并读取自定义字段，先调 `GET /project/api/project/team/{teamUUID}/fields` 获取字段目录，在 GraphQL 字段列表中注入 `_${customFieldUUID}`；若个别字段不被 GraphQL Schema 识别，自动回退至基础字段集。
2. **Stage 2（目标单据详情与讨论富化）**：
   - 按单号精确查单：使用 GraphQL `filter: { number_equal: <Int> }`（注意 `number` 需传整数）。
   - 单据完整字段与富文本描述：`GET /project/api/project/team/{teamUUID}/task/{taskUUID}/info`，将 `field_values[]` 结合 `/fields` 目录翻译为「中文字段名 → 选项显示文本」，并对 `desc_rich` 做 HTML 标签清洗。
   - 评论记录：`GET /project/api/project/team/{teamUUID}/task/{taskUUID}/messages?limit=50`，过滤 `discussion` / `comment` 类型消息。

---

### Step 4：研发度量统计与下游消息格式化（企微避坑）

1. **核心统计口径**：
   - **未完成（剩余）**：`statusCategory !== "done"`（忽略已完成/已关闭单据）。
   - **时间戳兼容**：ONES 不同接口可能返回 **10 位秒级**、**13 位毫秒级**或 **16 位微秒级**时间戳，统一归一化为毫秒（`num > 1e14 ? num / 1000 : num > 1e11 ? num : num * 1000`）后再计算日期与逾期状态。
   - **逾期判定**：取 `due = deadline ?? planEndDate`，归一化后小于当前时间即计为逾期。
   - **未排期判定**：`!planStartDate || !planEndDate`（缺少计划开始或计划结束任一字段即计为未排期）。
   - **单据直达链接**：`{baseUrl}/project/#/team/{teamUUID}/project/{projectUUID}/task/{taskUUID}`。
2. **下游企业微信推送渲染差异（实测高频坑）**：
   - **单条长度硬限制**：企微群 Webhook Markdown 上限为 **4096 UTF-8 字节**，安全分片阈值应设为 **`3800~3900` 字节**（务必按 UTF-8 字节数而非字符数切分，跨片时自动补齐标题 `（续）` 与当前分组人名 `**张三（续）**`）。
   - **普通群 Webhook vs 智能机器人（API 模式）语法差异**：
     - 普通群 Webhook 支持 `<font color="warning">`、`<font color="comment">` 颜色标签；若需 `@所有人`，必须切换为 `msgtype: "text"` 并传 `mentioned_list: ["@all"]`。
     - 企微智能机器人（`wss://openws.work.weixin.qq.com`）**不支持 `<font>` 标签**（会原样露出非法标签源码），必须改用纯标准 Markdown 加粗与 `⚠️` 符号标识逾期/未排期。

---

### Step 5：受控回写（计划排期更新与状态流转）

1. **回写计划开始 / 计划结束日期（`field027` / `field028`）**：
   - 先调用 `POST /project/api/project/team/{teamUUID}/stamps/data`（Body: `{ "field": 0 }`）动态读取 `field027` 与 `field028` 的 `type`（通常为 `5`，读取失败时兜底 `5`）。
   - 将 `YYYY-MM-DD` 转为当天本地零点 `00:00:00` 的 **Unix 秒级时间戳**。
   - 调用 `POST /project/api/project/team/{teamUUID}/tasks/update3`：
     ```json
     {
       "tasks": [
         {
           "uuid": "<taskUUID>",
           "field_values": [
             { "field_uuid": "field027", "type": 5, "value": 1765641600 },
             { "field_uuid": "field028", "type": 5, "value": 1765814400 }
           ]
         }
       ]
     }
     ```
2. **状态流转避坑**：
   - 带工作流约束的工作项（如缺陷/需求状态变更），**不要**直接通过 `update3` 强改 `status_uuid`，应调用工作流流转接口 `/project/api/project/team/{teamUUID}/task/{taskUUID}/new_transit`。

---

## 三、开箱即用辅助脚本（零依赖 Node.js CLI）

本 Skill 内置零外部依赖脚本 [ones_client.mjs](./scripts/ones_client.mjs)（Node.js 18+ 原生 `fetch`），配置环境变量 `ONES_BASE_URL`、`ONES_EMAIL`、`ONES_PASSWORD`（或当前目录 `.env`）后即可直接调用：

```bash
# 1. 验证登录连通性并自动识别默认 TeamUUID
node scripts/ones_client.mjs login

# 2. 列出当前账号的所有个人筛选器视图及筛选条件保存状态
node scripts/ones_client.mjs views [--team <TeamUUID>]

# 3. 拉取指定视图（支持传视图 UUID 或完整浏览器链接），输出人员汇总 / 排期明细 / 原始 JSON
node scripts/ones_client.mjs fetch-view --view "<ViewUUID或完整URL>" --mode summary
node scripts/ones_client.mjs fetch-view --view "<ViewUUID或完整URL>" --mode schedule --only-unscheduled
node scripts/ones_client.mjs fetch-view --view "<ViewUUID或完整URL>" --mode raw

# 4. 按工作项编号精确查单（加 --enrich 同时解析全部自定义字段中文名与评论）
node scripts/ones_client.mjs task --number 1024 --enrich

# 5. 回写计划排期（默认 dry-run 安全预演，确认无误后加 --apply 真实写入）
node scripts/ones_client.mjs update-schedule --number 1024 --start 2026-12-15 --end 2026-12-18 --dry-run
node scripts/ones_client.mjs update-schedule --number 1024 --start 2026-12-15 --end 2026-12-18 --apply
```

> 如需构建**零依赖 Windows 原生单文件 `.exe`**（无需安装 Node.js，利用系统自带 `.NET Framework 4.x csc.exe` 编译），请查阅参考手册中的 C# 移植要点。

---

## 四、详细协议与字段映射参考

完整的 REST / GraphQL 接口清单、`field001`~`field033` 映射表、`condition_groups` 操作符转换矩阵及跨语言实现细节，请按需查阅：
- [api-and-graphql-spec.md](./references/api-and-graphql-spec.md)
