# ONES 接口协议、字段映射与跨语言实现规范

本文档作为 `ones-integration` Skill 的详细协议参考手册，汇总经过私有化部署 ONES 实测验证的 REST / GraphQL 接口规范与避坑细节。

---

## 1. 核心接口速查表

所有业务请求（除 `auth/login` 外）均需携带请求头：
- `Content-Type: application/json`
- `Ones-User-Id: <userUUID>`
- `Ones-Auth-Token: <token>`

| 场景 | 方法与路径 | 说明与关键返回字段 |
| :--- | :--- | :--- |
| **账号登录** | `POST /project/api/project/auth/login` | Body: `{ "email": "...", "password": "..." }`。从 `data.user ?? data` 取 `uuid`、`token`，从 `user.teams ?? data.teams` 取团队列表。 |
| **个人筛选器视图列表** | `GET /project/api/project/team/{teamUUID}/user_filter_views` | 返回 `{ "views": [...] }`，每项含 `uuid`、`name`、`condition.condition_groups`、`sort`。 |
| **工作项 GraphQL 查询** | `POST /project/api/project/team/{teamUUID}/items/graphql` | Body: `{ "query": "...", "variables": { "filterGroup": [...], "orderBy": {...}, "limit": 500 } }`。 |
| **团队字段目录** | `GET /project/api/project/team/{teamUUID}/fields` | 返回 `{ "fields": [...] }`，含系统字段与自定义字段 `uuid`、`name`、`type`、`options[]`（枚举选项 `uuid -> value`）。 |
| **字段元数据 Stamp** | `POST /project/api/project/team/{teamUUID}/stamps/data` | Body: `{ "field": 0 }`。用于获取 `field027` / `field028` 等字段在 `update3` 中所需的精确整数 `type`（通常为 `5`）。 |
| **单据详情与富文本** | `GET /project/api/project/team/{teamUUID}/task/{taskUUID}/info` | 返回完整 `field_values[]`、`desc_rich`（富文本 HTML）、`desc`、`related_releases[]`。 |
| **单据评论与讨论** | `GET /project/api/project/team/{teamUUID}/task/{taskUUID}/messages?limit=50` | 返回评论列表（取 `messages ?? data`），筛选 `type` 为 `discussion` 或 `comment` 的记录。 |
| **批量/单条字段回写** | `POST /project/api/project/team/{teamUUID}/tasks/update3` | Body: `{ "tasks": [{ "uuid": "...", "field_values": [{ "field_uuid": "field027", "type": 5, "value": 1765641600 }] }] }`。 |
| **工作流状态流转** | `POST /project/api/project/team/{teamUUID}/task/{taskUUID}/new_transit` | 用于受工作流约束的状态变更，勿直接用 `update3` 覆写 `status_uuid`。 |
| **ONESQL 高级查询（可选）** | `POST /openapi/v3alpha/onesql/query?teamID={teamUUID}` | ONES v6.100+ 开放接口，需组织凭据或 OAuth Bearer Token（`read:onesql:query`），支持服务端 `StartOfDay(-7)` 时间过滤。 |

---

## 2. 系统字段 `fieldUUID` → GraphQL 字段名映射全表

在 `user_filter_views` 的 `condition_groups` 和 `sort` 中，字段标识通常形如 `field004` 或 `field_values.field004` 或 8 位自定义字段 UUID（如 `AbCd1234`）。转换为 GraphQL `Filter` / `OrderBy` 字段名时必须按以下规则转换：

1. 先剥离前缀 `field_values.`；
2. 命中下表时使用对应的 GraphQL 语义名；
3. 未命中下表但匹配 `/^field\d+$/i` 的内置字段（如 `field037`），保留原名；
4. 其他自定义字段 UUID（非下划线开头），统一添加前缀 `_`（即 `_${uuid}`）。

| ONES Field ID | GraphQL 字段名 | 中文含义 | 备注 |
| :--- | :--- | :--- | :--- |
| `field001` | `name` | 标题 | 字符串匹配常用 `name_match` |
| `field002` | `number` | 工作项编号 | 精确查询传整数：`number_equal: 1024` |
| `field003` | `owner` | 创建者 | 人员 UUID |
| `field004` | `assign` | 负责人 / 处理人 | 常见值为 `"$currentUser"`，需替换为当前 `userUUID` |
| `field005` | `status` | 工作项状态 | 实测确认：`field005` 为状态（部分旧文档与 `field007` 写反） |
| `field006` | `project` | 所属项目 | 项目 UUID |
| `field007` | `issueType` | 工作项类型 | 实测确认：`field007` 为工作项类型（需求/任务/缺陷等） |
| `field008` | `watchers` | 关注者 | 人员 UUID 列表 |
| `field009` | `createTime` | 创建时间 | 默认兜底排序字段 `createTime: "DESC"` |
| `field010` | `serverUpdateStamp` / `updateTime` | 更新时间 | 不同版本 GraphQL Schema 可能命名为 `serverUpdateStamp` 或 `updateTime` |
| `field011` | `subIssueType` | 子工作项类型 | UUID |
| `field012` | `priority` | 优先级 | 优先级选项 UUID |
| `field013` | `deadline` | 截止日期 | 计算逾期时优先取 `deadline ?? planEndDate` |
| `field014` | `severityLevel` | 严重程度 | 缺陷严重程度 |
| `field015` | `relatedCount` | 关联工作项数 | 整数 |
| `field016` | `desc` | 描述 | 列表轻量查询可用 `description` |
| `field017` | `sprint` | 所属迭代 | 迭代 UUID |
| `field018` | `estimatedHours` | 预估工时 | 数值 |
| `field019` | `totalEstimatedHours` | 总预估工时 | 数值 |
| `field020` | `remainingManhour` | 剩余工时 | 数值 |
| `field021` | `parent` | 父工作项 | 工作项 UUID |
| `field024` | `statusCategory` | 状态分类 | 枚举值：`to_do` / `in_progress` / `done`（统计未完成单用 `!== "done"`） |
| `field027` | `planStartDate` | 计划开始日期 | 排期核心字段，回写传当天本地 00:00:00 秒级时间戳 |
| `field028` | `planEndDate` | 计划完成日期 | 排期核心字段，回写传当天本地 00:00:00 秒级时间戳 |
| `field029` | `progress` | 进度 | 百分比数值 |
| `field030` | `publishVersion` | 发布版本 | 版本标识 |
| `field031` | `product` | 所属产品 | 产品 UUID |
| `field032` | `productModule` | 产品模块 | 模块 UUID |
| `field033` | `projectModule` | 项目模块 | 模块 UUID |

---

## 3. 视图 `condition` 操作符 → GraphQL `Filter` 转换矩阵

对于 `condition_groups` 中的单条条件 `cond`（含 `field_uuid`、`operate: { operate_id, predicate, negative, type }`、`value`）：

| 条件特征 (`predicate` / `operate_id`) | `negative == false` 转换结果 | `negative == true`（或 `exclude`）转换结果 |
| :--- | :--- | :--- |
| `empty` / `isEmpty` | `{ "<gqlField>_in": [""] }` | — |
| `not_empty` / `notEmpty` / `isNotEmpty` | `{ "<gqlField>_notIn": [""] }` | — |
| `match` / `contain` | `{ "<gqlField>_match": "<string>" }` | `{ "<gqlField>_notMatch": "<string>" }` |
| `in` / `include` / `exclude` | `{ "<gqlField>_in": [<array>] }` | `{ "<gqlField>_notIn": [<array>] }` |
| `equal`（当 `value` 为数组时） | `{ "<gqlField>_in": [<array>] }` | `{ "<gqlField>_notIn": [<array>] }` |
| `equal`（当 `value` 为标量时） | `{ "<gqlField>_equal": <val> }` | `{ "<gqlField>_notEqual": <val> }` |
| `date_range` / `range` / `rangeGte` / `rangeLte` | `{ "<gqlField>_range": { "gte": ..., "lte": ... } }` | — |

---

## 4. 标准 GraphQL 查询模板

```graphql
query QueryTasks($filterGroup: [Filter], $orderBy: OrderBy, $limit: Int) {
  tasks(filterGroup: $filterGroup, orderBy: $orderBy, limit: $limit) {
    uuid
    number
    name
    statusCategory
    status { uuid name }
    owner { uuid name }
    assign { uuid name }
    issueType { uuid name }
    priority { uuid value }
    project { uuid name }
    sprint { uuid name }
    planStartDate
    planEndDate
    deadline
    createTime
  }
}
```

---

## 5. Windows 零依赖单文件 EXE（C# / .NET Framework 4.x）移植要点

若需将 ONES 对接工具分发给无 Node.js / Python 环境的团队成员，在 Windows 10 / 11 上可直接调用系统内置编译器 `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe` 编译单文件 EXE（体积 < 150 KB）：

1. **TLS 协议声明**：程序入口首行务必设置 `ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | SecurityProtocolType.Tls11 | SecurityProtocolType.Tls;`，否则连接私有化 HTTPS（`:8443` 等）可能报 SSL/TLS 握手失败。
2. **零第三方 JSON 解析**：引用系统自带 `System.Web.Extensions.dll`，使用 `JavaScriptSerializer` 并调大 `MaxJsonLength = 50 * 1024 * 1024`（防止大视图 GraphQL 响应超出默认 2MB 上限抛异常）。
3. **运行时数据目录隔离**：默认读写 `%LOCALAPPDATA%\<AppName>\`（若检测到 EXE 同级目录存在 `.env` 则自动切换为便携模式），避免在源码或 EXE 二进制中嵌入任何团队配置。
