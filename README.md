# Skill Management

个人工作中总结与沉淀的 AI Agent Skills 集合。

## 目录结构

```text
skill-management/
├── README.md
├── CONTRIBUTING.md
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.md
│   │   └── suggestion.md
│   └── PULL_REQUEST_TEMPLATE.md
└── skills/
    └── <skill-name>/
        ├── SKILL.md          # Skill 核心说明与指令
        ├── references/       # 可选：参考资料与规范
        └── scripts/          # 可选：辅助脚本
```

## Skill 列表

| Skill | 说明 | 路径 |
| --- | --- | --- |
| `readonly-ops-triage` | 代码级强制只读远程运维排查 Skill（含只读 SSH 白名单、可控多级跳转、纯代码模块标签路由与三层收敛规范） | [skills/readonly-ops-triage](./skills/readonly-ops-triage) |
| `csdn-publisher` | CSDN 技术文章全流程对接与发布 Skill（含脱敏核验、H1 去重导入、配图/封面上传、摘要/标签/专栏配置、每日限额与草稿兜底规范） | [skills/csdn-publisher](./skills/csdn-publisher) |
| `ones-integration` | ONES 私有化/云端业务全链路对接 Skill（含链接解析、鉴权与团队自动识别、筛选器视图转 GraphQL、两段式字段/评论富化、人员汇总与排期统计、排期安全回写及零依赖 CLI） | [skills/ones-integration](./skills/ones-integration) |

## 使用方式

1. 克隆或下载本仓库：
   ```bash
   git clone https://github.com/wya261130-sudo/skill-management.git
   ```
2. 将 `skills/` 下需要的单个 Skill 目录复制到你的 Agent 全局或项目 Skill 目录中即可使用。

## 反馈与贡献

- **提 Bug / 提建议**：欢迎在 [Issues](../../issues) 中提交问题反馈或改进建议。
- **提交修复**：本仓库不开放直接推送权限。如需协助修复问题，请先 **Fork** 本仓库，在自己的分支修改后提交 **Pull Request**，经维护者审核通过后合并。详见 [CONTRIBUTING.md](./CONTRIBUTING.md)。
