#!/usr/bin/env node
// scripts/ones_client.mjs — Zero-dependency ONES integration client & CLI (Node.js 18+)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const FIELD_UUID_TO_GQL = {
  field001: "name",
  field002: "number",
  field003: "owner",
  field004: "assign",
  field005: "status",
  field006: "project",
  field007: "issueType",
  field008: "watchers",
  field009: "createTime",
  field010: "serverUpdateStamp",
  field011: "subIssueType",
  field012: "priority",
  field013: "deadline",
  field014: "severityLevel",
  field015: "relatedCount",
  field016: "desc",
  field017: "sprint",
  field018: "estimatedHours",
  field019: "totalEstimatedHours",
  field020: "remainingManhour",
  field021: "parent",
  field024: "statusCategory",
  field027: "planStartDate",
  field028: "planEndDate",
  field029: "progress",
  field030: "publishVersion",
  field031: "product",
  field032: "productModule",
  field033: "projectModule",
};

const TASK_GQL_FIELDS = `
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
`;

export function parseOnesUrl(input) {
  const raw = String(input ?? "").trim();
  const out = { baseUrl: "", teamUUID: "", viewUUID: "" };
  if (!raw) return out;

  const mBase = raw.match(/^(https?:\/\/[^/?#]+)/i);
  if (mBase) out.baseUrl = mBase[1].replace(/\/+$/, "");

  const mTeam = raw.match(/\/team\/([^/?#]+)/i);
  if (mTeam) out.teamUUID = mTeam[1];

  const mView = raw.match(/\/filter\/view\/([^/?#]+)/i);
  if (mView) out.viewUUID = mView[1];

  return out;
}

export function mapFieldUUID(fieldUUID) {
  if (!fieldUUID) return null;
  const clean = String(fieldUUID).replace(/^field_values\./, "");
  if (FIELD_UUID_TO_GQL[clean]) return FIELD_UUID_TO_GQL[clean];
  if (/^field\d+$/i.test(clean)) return clean;
  return clean.startsWith("_") ? clean : `_${clean}`;
}

export function convertConditionToFilterEntry(cond) {
  if (!cond || !cond.field_uuid) return null;
  const op = cond.operate || {};
  const opId = op.operate_id || "";
  const predicate = op.predicate || "";
  const negative = Boolean(op.negative);
  const val = cond.value;

  const gqlField = mapFieldUUID(cond.field_uuid);
  if (!gqlField) return null;

  if (opId === "empty" || opId === "isEmpty" || predicate === "empty") {
    return { key: `${gqlField}_in`, value: [""] };
  }
  if (opId === "notEmpty" || opId === "isNotEmpty" || predicate === "not_empty") {
    return { key: `${gqlField}_notIn`, value: [""] };
  }

  if (val === null || val === undefined || val === "") return null;
  if (Array.isArray(val) && val.length === 0) return null;

  if (predicate === "match" || opId === "match" || opId === "contain") {
    return {
      key: `${gqlField}_${negative ? "notMatch" : "match"}`,
      value: Array.isArray(val) ? String(val[0] ?? "") : String(val),
    };
  }
  if (predicate === "in" || opId === "include" || opId === "exclude" || opId === "in") {
    const arr = Array.isArray(val) ? val : [val];
    return {
      key: `${gqlField}_${negative || opId === "exclude" ? "notIn" : "in"}`,
      value: arr,
    };
  }
  if (predicate === "equal" || opId === "equal") {
    if (Array.isArray(val)) {
      return { key: `${gqlField}_${negative ? "notIn" : "in"}`, value: val };
    }
    return { key: `${gqlField}_${negative ? "notEqual" : "equal"}`, value: val };
  }
  if (predicate === "date_range" || predicate === "range" || opId.startsWith("range")) {
    if (typeof val === "object" && !Array.isArray(val)) {
      return { key: `${gqlField}_range`, value: val };
    }
    const rangeObj = {};
    if (op.type === "gte" || opId === "rangeGte") rangeObj.gte = val;
    else if (op.type === "lte" || opId === "rangeLte") rangeObj.lte = val;
    else if (op.type === "gt") rangeObj.gt = val;
    else if (op.type === "lt") rangeObj.lt = val;
    else rangeObj.equal = val;
    return { key: `${gqlField}_range`, value: rangeObj };
  }

  if (Array.isArray(val)) {
    return { key: `${gqlField}_${negative ? "notIn" : "in"}`, value: val };
  }
  return { key: `${gqlField}_equal`, value: val };
}

export function convertSortToOrderBy(sortList) {
  if (!Array.isArray(sortList) || sortList.length === 0) return { createTime: "DESC" };
  const orderBy = {};
  for (const item of sortList) {
    if (!item || typeof item !== "object") continue;
    for (const [rawKey, spec] of Object.entries(item)) {
      const gqlField = mapFieldUUID(rawKey);
      if (!gqlField) continue;
      const dir = String(spec?.order || spec || "desc").toUpperCase();
      orderBy[gqlField] = dir === "ASC" ? "ASC" : "DESC";
    }
  }
  return Object.keys(orderBy).length ? orderBy : { createTime: "DESC" };
}

export function normalizeTimestampMs(ts) {
  if (ts === null || ts === undefined || ts === "") return null;
  const num = Number(ts);
  if (!Number.isFinite(num) || num <= 0) return null;
  if (num > 1e14) return Math.floor(num / 1000); // microseconds -> ms
  if (num > 1e11) return num;                    // milliseconds
  return num * 1000;                             // seconds -> ms
}

export function formatShortDate(ts) {
  const ms = normalizeTimestampMs(ts);
  if (!ms) return "";
  const dt = new Date(ms);
  const nowYear = new Date().getFullYear();
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return yyyy === nowYear ? `${mm}-${dd}` : `${yyyy}-${mm}-${dd}`;
}

export function parseLocalDateToUnixSec(dateStr) {
  const m = String(dateStr ?? "").trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) throw new Error(`无效日期格式 "${dateStr}"，请使用 YYYY-MM-DD`);
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
  if (Number.isNaN(dt.getTime())) throw new Error(`无效日期 "${dateStr}"`);
  return Math.floor(dt.getTime() / 1000);
}

export function stripHtml(html) {
  if (!html) return "";
  return String(html)
    .replace(/<img[^>]*>/gi, "[image]")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function loadDotEnv(envFilePath) {
  const map = {};
  if (!envFilePath || !fs.existsSync(envFilePath)) return map;
  for (const raw of fs.readFileSync(envFilePath, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const normalized = line.startsWith("export ") ? line.slice(7) : line;
    const idx = normalized.indexOf("=");
    if (idx < 1) continue;
    const k = normalized.slice(0, idx).trim();
    let v = normalized.slice(idx + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    map[k] = v;
  }
  return map;
}

export function loadConfig(overrides = {}) {
  const envFile = overrides.envFile || path.join(process.cwd(), ".env");
  const fileVars = loadDotEnv(envFile);
  const pick = (key) => overrides[key] || process.env[key] || fileVars[key] || "";

  let baseUrl = pick("ONES_BASE_URL").replace(/\/+$/, "");
  let teamUUID = pick("ONES_TEAM_UUID");
  let viewUUID = pick("ONES_VIEW_UUID");
  const viewUrl = pick("ONES_VIEW_URL");

  if (viewUrl) {
    const parsed = parseOnesUrl(viewUrl);
    if (!baseUrl && parsed.baseUrl) baseUrl = parsed.baseUrl;
    if (!teamUUID && parsed.teamUUID) teamUUID = parsed.teamUUID;
    if (!viewUUID && parsed.viewUUID) viewUUID = parsed.viewUUID;
  }
  if (baseUrl && baseUrl.includes("/team/")) {
    const parsed = parseOnesUrl(baseUrl);
    if (parsed.baseUrl) baseUrl = parsed.baseUrl;
    if (!teamUUID && parsed.teamUUID) teamUUID = parsed.teamUUID;
  }

  return {
    baseUrl,
    teamUUID,
    viewUUID,
    email: pick("ONES_EMAIL"),
    password: pick("ONES_PASSWORD"),
    timeoutMs: Number(pick("REQUEST_TIMEOUT_MS") || 30000) || 30000,
  };
}

export class OnesClient {
  constructor(config) {
    this.config = config;
    this.auth = null;
    this._planFieldTypes = null;
  }

  async _fetch(url, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs || 30000);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  async login() {
    if (!this.config.baseUrl) {
      throw new Error("缺少 ONES_BASE_URL（例如 https://ones.example.com）。");
    }
    if (!this.config.email || !this.config.password) {
      throw new Error("缺少 ONES_EMAIL 或 ONES_PASSWORD。");
    }

    const res = await this._fetch(`${this.config.baseUrl}/project/api/project/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: this.config.email, password: this.config.password }),
    });

    if (!res.ok) {
      throw new Error(`ONES 登录失败 (${res.status}): ${await res.text()}`);
    }

    const data = await res.json();
    const user = data.user ?? data;
    const teams = user.teams ?? data.teams ?? [];
    this.auth = {
      token: user.token ?? "",
      userUUID: user.uuid ?? "",
      orgUUID: user.org_uuid ?? "",
      teams: teams.map((t) => ({ uuid: t.uuid, name: t.name })),
      primaryTeamUUID: teams[0]?.uuid ?? "",
    };

    if (!this.auth.token || !this.auth.userUUID) {
      throw new Error("ONES 登录返回缺少 token 或 uuid。");
    }
    if (!this.config.teamUUID && this.auth.primaryTeamUUID) {
      this.config.teamUUID = this.auth.primaryTeamUUID;
    }
    return this.auth;
  }

  async ensureAuth() {
    if (!this.auth) await this.login();
    return this.auth;
  }

  async resolveTeamUUID(teamUUID) {
    const auth = await this.ensureAuth();
    const resolved = teamUUID || this.config.teamUUID || auth.primaryTeamUUID;
    if (!resolved) {
      throw new Error("未能自动识别 TeamUUID，请通过 --team 或完整视图链接指定。");
    }
    return resolved;
  }

  async request(method, pathName, body) {
    const sendOnce = async () => {
      const auth = await this.ensureAuth();
      return this._fetch(`${this.config.baseUrl}${pathName}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          "Ones-User-Id": auth.userUUID,
          "Ones-Auth-Token": auth.token,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    };

    let res = await sendOnce();
    if (res.status === 401) {
      this.auth = null;
      res = await sendOnce();
    }
    if (!res.ok) {
      const text = await res.text();
      const err = new Error(`ONES API ${method} ${pathName} 失败 (${res.status}): ${text.slice(0, 400)}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  async graphql(teamUUID, query, variables) {
    const team = await this.resolveTeamUUID(teamUUID);
    const res = await this.request("POST", `/project/api/project/team/${team}/items/graphql`, {
      query,
      variables,
    });
    if (res?.errors?.length) {
      throw new Error(`ONES GraphQL 报错: ${JSON.stringify(res.errors)}`);
    }
    return res;
  }

  extractFilterGroup(view, currentUserUUID = "") {
    const groups = view?.condition?.condition_groups;
    const filterGroup = [];
    const replaceVars = (v) => {
      if (v === "$currentUser" && currentUserUUID) return currentUserUUID;
      if (Array.isArray(v)) return v.map(replaceVars);
      if (v && typeof v === "object") {
        return Object.fromEntries(Object.entries(v).map(([k, val]) => [k, replaceVars(val)]));
      }
      return v;
    };

    if (Array.isArray(groups)) {
      for (const group of groups) {
        if (!Array.isArray(group)) continue;
        const filterObj = {};
        for (const cond of group) {
          const entry = convertConditionToFilterEntry(cond);
          if (entry) {
            filterObj[entry.key] = replaceVars(entry.value);
          }
        }
        if (Object.keys(filterObj).length > 0) filterGroup.push(filterObj);
      }
    }
    return filterGroup;
  }

  async listViews(teamUUID) {
    const auth = await this.ensureAuth();
    const team = await this.resolveTeamUUID(teamUUID);
    const data = await this.request("GET", `/project/api/project/team/${team}/user_filter_views`);
    return (data?.views ?? []).map((v) => {
      const filterGroup = this.extractFilterGroup(v, auth.userUUID);
      return {
        uuid: v.uuid,
        name: v.name || v.uuid,
        url: `${this.config.baseUrl}/project/#/workspace/team/${team}/filter/view/${v.uuid}`,
        hasConditions: filterGroup.length > 0,
        filterGroup,
        sort: v.sort,
      };
    });
  }

  async fetchViewTasks({ view, teamUUID, limit = 500 } = {}) {
    let targetViewKey = String(view || this.config.viewUUID || "").trim();
    let targetTeam = teamUUID;

    if (targetViewKey.includes("http://") || targetViewKey.includes("https://") || targetViewKey.includes("/team/")) {
      const parsed = parseOnesUrl(targetViewKey);
      if (parsed.baseUrl && !this.config.baseUrl) this.config.baseUrl = parsed.baseUrl;
      if (parsed.teamUUID) targetTeam = parsed.teamUUID;
      if (parsed.viewUUID) targetViewKey = parsed.viewUUID;
    }

    const team = await this.resolveTeamUUID(targetTeam);
    const views = await this.listViews(team);
    const hit = views.find((v) => v.uuid === targetViewKey || v.name === targetViewKey);
    if (!hit) {
      throw new Error(`在团队 ${team} 的筛选器视图列表中未找到 "${targetViewKey}"。`);
    }
    if (!hit.hasConditions) {
      throw new Error(`视图「${hit.name}」(${hit.uuid}) 尚未保存有效筛选条件，请先在 ONES 网页端点击「保存」。`);
    }

    const orderBy = convertSortToOrderBy(hit.sort);
    const query = `
      query QueryTasks($filterGroup: [Filter], $orderBy: OrderBy, $limit: Int) {
        tasks(filterGroup: $filterGroup, orderBy: $orderBy, limit: $limit) {
          ${TASK_GQL_FIELDS}
        }
      }
    `;

    let res;
    try {
      res = await this.graphql(team, query, { filterGroup: hit.filterGroup, orderBy, limit });
    } catch (err) {
      if (err.status === 400 && /failed to find field/i.test(err.message)) {
        res = await this.graphql(team, query, {
          filterGroup: hit.filterGroup,
          orderBy: { createTime: "DESC" },
          limit,
        });
      } else {
        throw err;
      }
    }

    return {
      teamUUID: team,
      viewUUID: hit.uuid,
      viewName: hit.name,
      viewUrl: hit.url,
      tasks: res?.data?.tasks ?? [],
    };
  }

  async fetchFieldCatalog(teamUUID) {
    const team = await this.resolveTeamUUID(teamUUID);
    const res = await this.request("GET", `/project/api/project/team/${team}/fields`);
    const byUUID = new Map();
    for (const f of res?.fields ?? []) {
      const options = new Map();
      for (const opt of f.options ?? []) {
        if (opt?.uuid) options.set(opt.uuid, opt.value ?? opt.name ?? "");
      }
      byUUID.set(f.uuid, {
        uuid: f.uuid,
        name: f.name || f.uuid,
        type: typeof f.type === "object" ? f.type?.uuid : f.type,
        options,
      });
    }
    return byUUID;
  }

  async findTask({ number, uuid, teamUUID } = {}) {
    const team = await this.resolveTeamUUID(teamUUID);
    const filter = uuid ? { uuid_equal: String(uuid) } : { number_equal: Number(number) };
    const res = await this.graphql(
      team,
      `query FindTask($filter: Filter) {
        tasks(filter: $filter, limit: 5) {
          ${TASK_GQL_FIELDS}
        }
      }`,
      { filter }
    );
    const list = res?.data?.tasks ?? [];
    if (number) return list.find((t) => Number(t.number) === Number(number)) ?? list[0] ?? null;
    return list[0] ?? null;
  }

  async enrichTaskDetail(taskUUID, teamUUID) {
    const team = await this.resolveTeamUUID(teamUUID);
    const [fieldMap, info, msgRes] = await Promise.all([
      this.fetchFieldCatalog(team),
      this.request("GET", `/project/api/project/team/${team}/task/${taskUUID}/info`),
      this.request("GET", `/project/api/project/team/${team}/task/${taskUUID}/messages?limit=50`).catch(() => ({})),
    ]);

    const resolveVal = (v, meta) => {
      if (v === null || v === undefined || v === "") return "";
      if (Array.isArray(v)) return v.map((item) => resolveVal(item, meta)).filter(Boolean).join(", ");
      if (typeof v === "object") return v.name || v.value || v.title || v.uuid || "";
      const s = String(v);
      return meta?.options?.get(s) ?? s;
    };

    const customFields = {};
    for (const fv of info?.field_values ?? []) {
      const meta = fieldMap.get(fv.field_uuid);
      const label = meta?.name || fv.field_uuid;
      const formatted = resolveVal(fv.value, meta);
      if (formatted !== "") customFields[label] = formatted;
    }

    const rawMsgs = msgRes?.messages ?? msgRes?.data ?? [];
    const discussions = rawMsgs
      .filter((m) => m && (m.type === "discussion" || m.type === "comment" || m.message || m.text))
      .map((m) => ({
        author: m.from?.name || m.owner?.name || "",
        text: stripHtml(m.message || m.text || ""),
      }))
      .filter((m) => m.text);

    return {
      uuid: taskUUID,
      description: stripHtml(info?.desc_rich || info?.desc || ""),
      customFields,
      discussions,
    };
  }

  async getPlanFieldTypes(teamUUID) {
    if (this._planFieldTypes) return this._planFieldTypes;
    const team = await this.resolveTeamUUID(teamUUID);
    try {
      const sd = await this.request("POST", `/project/api/project/team/${team}/stamps/data`, { field: 0 });
      const fields = sd?.field?.fields ?? [];
      this._planFieldTypes = {
        field027: fields.find((f) => f.uuid === "field027")?.type ?? 5,
        field028: fields.find((f) => f.uuid === "field028")?.type ?? 5,
      };
    } catch {
      this._planFieldTypes = { field027: 5, field028: 5 };
    }
    return this._planFieldTypes;
  }

  async updateTaskSchedule({ number, uuid, startDate, endDate, teamUUID, apply = false } = {}) {
    const team = await this.resolveTeamUUID(teamUUID);
    const task = await this.findTask({ number, uuid, teamUUID: team });
    if (!task) {
      throw new Error(`未找到目标工作项 (${uuid || "#" + number})。`);
    }

    const types = await this.getPlanFieldTypes(team);
    const fieldValues = [];
    if (startDate) {
      fieldValues.push({
        field_uuid: "field027",
        type: types.field027,
        value: parseLocalDateToUnixSec(startDate),
      });
    }
    if (endDate) {
      fieldValues.push({
        field_uuid: "field028",
        type: types.field028,
        value: parseLocalDateToUnixSec(endDate),
      });
    }
    if (fieldValues.length === 0) {
      throw new Error("请至少提供 --start YYYY-MM-DD 或 --end YYYY-MM-DD。");
    }

    const payload = { tasks: [{ uuid: task.uuid, field_values: fieldValues }] };
    const preview = {
      mode: apply ? "APPLIED" : "DRY_RUN",
      task: {
        uuid: task.uuid,
        number: task.number,
        name: task.name,
        assignee: task.assign?.name || "未指派",
        previousPlanStart: formatShortDate(task.planStartDate) || null,
        previousPlanEnd: formatShortDate(task.planEndDate) || null,
      },
      proposed: {
        planStartDate: startDate || "(保持不变)",
        planEndDate: endDate || "(保持不变)",
      },
      endpoint: `POST /project/api/project/team/${team}/tasks/update3`,
      payload,
    };

    if (!apply) return preview;

    const response = await this.request("POST", `/project/api/project/team/${team}/tasks/update3`, payload);
    return { ...preview, response };
  }
}

export function formatSummaryMarkdown(viewResult) {
  const nowMs = Date.now();
  const stats = new Map();
  let totalRem = 0;
  let totalOver = 0;
  let totalUnsched = 0;

  for (const t of viewResult.tasks) {
    if (String(t.statusCategory || "").toLowerCase() === "done") continue;
    const assignee = t.assign?.name || "未指派";
    if (!stats.has(assignee)) stats.set(assignee, { name: assignee, remaining: 0, overdue: 0, unscheduled: 0 });
    const row = stats.get(assignee);
    row.remaining += 1;
    totalRem += 1;

    const dueMs = normalizeTimestampMs(t.deadline ?? t.planEndDate);
    if (dueMs && dueMs < nowMs) {
      row.overdue += 1;
      totalOver += 1;
    }
    if (!t.planStartDate || !t.planEndDate) {
      row.unscheduled += 1;
      totalUnsched += 1;
    }
  }

  const rows = [...stats.values()].sort(
    (a, b) => b.remaining - a.remaining || b.overdue - a.overdue || a.name.localeCompare(b.name, "zh-CN")
  );

  const lines = [
    `### 📊 ${viewResult.viewName}`,
    `> 合计：剩余 **${totalRem}** ｜ 逾期 **${totalOver}** ｜ 未排期 **${totalUnsched}**`,
    "",
  ];
  if (rows.length === 0) {
    lines.push("当前视图暂无未完成工作项。");
  } else {
    for (const r of rows) {
      lines.push(`- **${r.name}**：剩余 **${r.remaining}** ｜ 逾期 ${r.overdue ? `**${r.overdue}** ⚠️` : "0"} ｜ 未排期 ${r.unscheduled ? `**${r.unscheduled}**` : "0"}`);
    }
  }
  lines.push(`\n🔗 [查看 ONES 原视图](${viewResult.viewUrl})`);
  return lines.join("\n");
}

export function formatScheduleMarkdown(viewResult, { baseUrl = "", onlyUnscheduled = false } = {}) {
  const active = viewResult.tasks.filter((t) => String(t.statusCategory || "").toLowerCase() !== "done");
  const totalUnsched = active.filter((t) => !t.planStartDate || !t.planEndDate).length;
  const filtered = onlyUnscheduled ? active.filter((t) => !t.planStartDate || !t.planEndDate) : active;

  const groups = new Map();
  for (const t of filtered) {
    const assignee = t.assign?.name || "未指派";
    if (!groups.has(assignee)) groups.set(assignee, []);
    groups.get(assignee).push(t);
  }

  const sortedGroups = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  const titleSuffix = onlyUnscheduled ? "（未排期明细）" : "（排期明细）";
  const lines = [
    `### 📅 ${viewResult.viewName}${titleSuffix}`,
    `> 共 **${active.length}** 项（未排期 **${totalUnsched}** 项）`,
  ];

  if (sortedGroups.length === 0) {
    lines.push("", onlyUnscheduled ? "当前视图所有工作项均已排期。" : "当前视图暂无未完成工作项。");
  } else {
    for (const [person, items] of sortedGroups) {
      const personUnsched = items.filter((t) => !t.planStartDate || !t.planEndDate).length;
      lines.push(`\n**${person}**（${items.length} 项${personUnsched ? `｜未排期 ${personUnsched}` : ""}）`);
      for (const t of items) {
        const s = formatShortDate(t.planStartDate);
        const e = formatShortDate(t.planEndDate);
        const plan = s && e ? `排期 ${s} ~ ${e}` : s || e ? `⚠️ 排期 ${s || "未填"} ~ ${e || "未填"}` : "⚠️ 未排期";
        const link =
          baseUrl && t.project?.uuid && t.uuid
            ? `${baseUrl}/project/#/team/${viewResult.teamUUID}/project/${t.project.uuid}/task/${t.uuid}`
            : viewResult.viewUrl;
        const num = t.number ? `#${t.number} ` : "";
        lines.push(`- [${num}${t.name}](${link}) ｜ ${plan}`);
      }
    }
  }
  lines.push(`\n🔗 [查看 ONES 原视图](${viewResult.viewUrl})`);
  return lines.join("\n");
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) {
        args[key] = true;
      } else {
        args[key] = next;
        i++;
      }
    } else {
      args._.push(token);
    }
  }
  return args;
}

function printHelp() {
  console.log(`Usage: node scripts/ones_client.mjs <command> [options]

Commands:
  login                                          Verify ONES login & auto-detect TeamUUID
  views [--team <UUID>]                          List user filter views and condition status
  fetch-view --view <UUID|URL|Name> [options]    Fetch view tasks (--mode summary|schedule|raw, --only-unscheduled)
  task (--number <N> | --uuid <UUID>) [--enrich] Find a task by number/UUID and optionally enrich custom fields & discussions
  update-schedule (--number <N> | --uuid <UUID>) --start YYYY-MM-DD --end YYYY-MM-DD [--dry-run | --apply]

Environment / .env variables:
  ONES_BASE_URL, ONES_EMAIL, ONES_PASSWORD, [ONES_TEAM_UUID], [ONES_VIEW_UUID]`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];
  if (!cmd || cmd === "help" || args.help) {
    printHelp();
    return;
  }

  const cfg = loadConfig({
    envFile: args["env-file"],
    ONES_BASE_URL: args["base-url"],
    ONES_TEAM_UUID: args.team,
  });
  const client = new OnesClient(cfg);

  if (cmd === "login") {
    const auth = await client.login();
    console.log(
      JSON.stringify(
        {
          ok: true,
          baseUrl: cfg.baseUrl,
          userUUID: auth.userUUID,
          primaryTeamUUID: auth.primaryTeamUUID,
          teams: auth.teams,
        },
        null,
        2
      )
    );
    return;
  }

  if (cmd === "views") {
    const views = await client.listViews(args.team);
    console.log(
      JSON.stringify(
        views.map(({ uuid, name, hasConditions, url }) => ({ uuid, name, hasConditions, url })),
        null,
        2
      )
    );
    return;
  }

  if (cmd === "fetch-view") {
    const result = await client.fetchViewTasks({
      view: args.view,
      teamUUID: args.team,
      limit: Number(args.limit || 500),
    });
    const mode = String(args.mode || "summary").toLowerCase();
    if (mode === "raw") {
      console.log(JSON.stringify(result, null, 2));
    } else if (mode === "schedule") {
      console.log(
        formatScheduleMarkdown(result, {
          baseUrl: client.config.baseUrl,
          onlyUnscheduled: Boolean(args["only-unscheduled"]),
        })
      );
    } else {
      console.log(formatSummaryMarkdown(result));
    }
    return;
  }

  if (cmd === "task") {
    const task = await client.findTask({ number: args.number, uuid: args.uuid, teamUUID: args.team });
    if (!task) {
      console.error("Task not found.");
      process.exitCode = 1;
      return;
    }
    if (args.enrich) {
      const detail = await client.enrichTaskDetail(task.uuid, args.team);
      console.log(JSON.stringify({ ...task, detail }, null, 2));
    } else {
      console.log(JSON.stringify(task, null, 2));
    }
    return;
  }

  if (cmd === "update-schedule") {
    const res = await client.updateTaskSchedule({
      number: args.number,
      uuid: args.uuid,
      startDate: args.start,
      endDate: args.end,
      teamUUID: args.team,
      apply: Boolean(args.apply),
    });
    console.log(JSON.stringify(res, null, 2));
    return;
  }

  throw new Error(`Unknown command "${cmd}". Run with --help for usage.`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  main().catch((err) => {
    console.error(`[ones-integration] ERROR: ${err.message}`);
    process.exitCode = 1;
  });
}
