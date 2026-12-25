<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/lockup-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/lockup-light.svg">
    <img alt="Cabinet" src="./docs/assets/lockup-light.svg" width="360">
  </picture>
</h1>

**Cabinet** 是一款面向 Obsidian 桌面端的离线个人资料管理插件。通过可组合的字段、模板与多模板视图管理账号、邮箱、访问密钥及任意自定义资料。每条记录保存为一份纯随机命名的 Markdown 笔记，兼容 Obsidian 原生属性。

## 核心能力

- **字段与模板组合**：11 种基础字段类型（文本、数字、网址、平台、邮箱、电话、选择、开关、日期、密码/密钥、TOTP 动态验证码）。公共字段可跨模板复用并保留独立别名与列表覆盖；字段类型与 YAML 属性名在首次保存后永久锁定。
- **配置库与预设**：内置登录账号、邮箱、访问密钥三组中英文启动预设（仅创建期生效，升级绝不覆盖用户配置）；支持模板复制与字段独立化、停用/启用、全库重扫引用保护删除、选项列表及便携本地静态图标（`_config/icons/`，魔数校验 PNG/JPEG/WebP/GIF ≤ 512 KB，拒绝 SVG）。
- **多模板视图（TanStack Table v9）** 将「全部记录」集中在一张表中。自定义视图默认按模板分表，可临时合表。支持选列、调整列序、拖动或用键盘调宽、查看表头别名、精确大整数与时区感知日期排序（空值与密文始终置底）。各面板的搜索和筛选互相独立。
- **字段级加密与系统身份验证** 支持使用 Web Crypto AES-256-GCM 按字段加密、离线生成 RFC 6238 TOTP 动态验证码和逐条复制账号恢复码。数据目录保存包装后的目录密钥，Cabinet 将独立恢复凭证保存在本机 `SecretStorage` 中。
- **国际化（离线打包）**：内置简体中文与英文（`i18next` + `react-i18next` + 原生 `Intl`），新目录默认跟随 Obsidian，支持按数据目录独立配置并即时切换而不丢失草稿。
- **离线安装** 仅需三个文件（`main.js`、`styles.css`、`manifest.json`）。无需额外安装原生辅助程序，也不从网络加载运行时资源。

## 数据目录结构

```text
<数据目录>/
├── _config/
│   ├── schema.json      # 选项、列表、公共字段与模板定义
│   ├── views.json       # 视图标签页、模板范围、列布局/宽度/排序
│   ├── settings.json    # 目录语言与查看验证偏好
│   ├── vault-key.md     # 包装后的目录密钥及 PBKDF2-SHA256 派生参数
│   └── icons/           # SHA-256 内容寻址的便携静态图标
└── records/
    └── <随机编号>.md     # 单条记录（模板字段值在 YAML，临时字段在正文代码块）
```

- **选择目录** 在设置中填写相对于当前仓库的路径。Cabinet 只在空目录或尚不存在的路径初始化。已有目录须通过 Cabinet 配置和格式检查。
- **备份与迁移**：备份时复制整个数据目录，并将恢复凭证（在「设置 → Cabinet → 备份与迁移」中按需查看）单独保存在目录之外。新设备确认挂载已有目录后，需凭该恢复凭证恢复本机授权。
- **系统身份验证支持情况**：
  - **macOS**：通过系统 `osascript`（JXA）调起 LocalAuthentication，已实测支持 Touch ID 与登录密码回退（无需额外安装二进制组件）。
  - **其他平台 / 不支持环境**：自动隐藏开启开关；若迁移的目录已开启查看验证，用户在凭独立恢复凭证完成本机授权后可明确选择保留或关闭。

## 公开数据格式 v1

Cabinet 0.1.0 将现有目录结构定为首个公开数据基线。数据格式独立于插件版本，`versions.json` 只记录每版插件所需的最低 Obsidian 版本。打开符合 v1 的目录不会改写文件、合并预设或重新加密。

| 数据         | v1 标记                                                                                         |
| ------------ | ----------------------------------------------------------------------------------------------- |
| 目录与模板   | `_config/schema.json` 中的 `format` 为 `template-records`，`version` 为整数 `1`                 |
| 视图与偏好   | `views.json` 和 `settings.json` 各自的 `version` 为整数 `1`                                     |
| 目录密钥     | `vault-key.md` 中的 `format` 为 `cabinet-key`，`version` 为整数 `1`                             |
| 记录         | `record_type` 为 `record`，`record_version` 为整数 `1`，同一版本也适用于正文的 `record-data` 块 |
| 加密字段     | `cb1:` 前缀，加密内容同时包含值 `v` 和字段类型 `kind`                                           |
| 独立恢复凭证 | `CAB1-` 前缀，单独保管                                                                          |

**兼容范围从公开格式 v1 开始。** 仅凭 `cb1:` 前缀无法确认密文中是否包含字段类型。Cabinet 会在用户请求解密时校验。所有缺少类型、类型不一致或值不符合类型的密文都会保持遮盖，包括 TOTP 和临时字段。插件不会猜测类型或自动转换。

## 安装（离线标准三文件）

从 Release 获取或自行构建以下三个文件，复制到 `<Vault>/.obsidian/plugins/cabinet/` 并在 Obsidian 中启用 **Cabinet**：

- `main.js`
- `styles.css`
- `manifest.json`

## 领域词汇与架构决策

[领域词汇表](GLOSSARY.md) 解释公共字段、模板字段、历史字段和临时字段的区别，以及视图、加密与授权相关术语。

| 主题       | 架构决策记录（ADR）                                                                                                                 |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 记录与配置 | [0001 一条记录一份笔记](docs/adr/0001-one-note-per-record.md) · [0002 预设只在创建时提供初值](docs/adr/0002-presets-at-creation.md) |
| 字段与视图 | [0003 按公共字段合表](docs/adr/0003-shared-field-identity.md) · [0004 配置变化时保留原值](docs/adr/0004-record-owned-values.md)     |
| 加密与授权 | [0005 逐个字段加密](docs/adr/0005-field-encryption.md) · [0006 本机授权与查看验证分开](docs/adr/0006-device-authorization.md)       |
| 格式兼容   | [0007 按目录和组件的格式版本决定能否写入](docs/adr/0007-directory-format-versions.md)                                               |

## 开发与验证

需要 Node `>= 26` 与 `pnpm`。安装依赖后可直接运行 `pnpm test`，冒烟测试会在临时目录中构建发行版。校验 `dist/` 时请先运行 `pnpm build:release`。参见[测试指南](tests/README.md)中的用例索引、示例数据和 Obsidian 实机检查清单。

```sh
pnpm install --frozen-lockfile
pnpm dev              # 开发监听（仅在配置 OBSIDIAN_PLUGIN_DIR 时同步至测试插件目录）
pnpm build:release    # 生产构建（仅输出 dist/ 三文件）
pnpm knip             # 查找未使用的文件、依赖和导出，以及无法解析的导入
pnpm check            # Oxfmt 格式检查 + Oxlint（含纯领域边界）+ tsc 类型检查 + Knip
pnpm test             # Vitest 全量单元 / 集成 / 打包冒烟测试
pnpm check:all        # 依次执行 pnpm check 和 pnpm test，与推送前的检查一致
pnpm verify:release   # 校验版本号、manifest、versions.json、产物隔离与 SHA-256
pnpm package:release  # 构建 + 校验 + 生成 release/cabinet-<version>.zip
pnpm bench            # 运行 5,050 条虚构记录的离线性能基准
```

### Git 钩子

在 Git 仓库中运行 `pnpm install` 时，`prepare` 会自动安装钩子。修改 `package.json` 中的钩子命令后，运行 `pnpm run prepare` 重新安装。

- **提交前**，`lint-staged` 调用 Oxfmt 格式化已暂存的文件，并将格式化结果加入本次提交。部分暂存文件中的其他改动会保留在工作区。
- **推送前**，`pnpm check:all` 检查当前工作区并运行全量测试。任何一步失败都会中止推送。未提交的改动也会影响检查结果。

### GitHub 自动检查

- [CI](.github/workflows/ci.yml) 在推送、拉取请求或手动触发时运行 `pnpm check:all` 和 `pnpm package:release`，验证发行包后不自动发布。
- Gitleaks 并行扫描当前提交及其历史，日志会遮盖匹配内容。[扫描配置](.gitleaks.toml) 只对 TOTP 测试文件中的两个 RFC 6238 公开测试值设置例外。本地安装 Gitleaks 后，可在提交前运行 `gitleaks git --staged --redact` 检查暂存内容。
- [Dependabot](.github/dependabot.yml) 每周检查 pnpm 依赖和 GitHub Actions。次版本和补丁更新按生产依赖、开发依赖和 Actions 分组，主版本更新单独审查。

## 升级与回退

1. 更新前先同步完所有设备，备份完整数据目录和独立恢复凭证。使用同一目录的设备应一起更新。回退前确认目标插件支持现有数据格式。
2. Cabinet 在打开目录、收到同步变更及写入前检查版本。发现不支持的目录配置、记录或密文版本时，会停止该目录的写入，清除当前解锁状态，并显示相关文件。新版视图不会按损坏视图回退。
3. 遇到版本提示时，先确认同步已完成，再使用支持该格式的插件。若要回退到不兼容的旧版，应恢复与它匹配的完整备份。保留当前目录原件，不要手动修改版本号或混用不同备份中的密钥和记录。恢复后可点击「重新检查目录」。

**后续格式变更**由 [数据格式定义](src/data-format.ts) 管理。任何会使旧版无法安全写入的改动都应先提升 `schema.json` 的目录版本，再更新受影响的组件版本。Cabinet 不自动升级或降级数据格式。

## 许可证

[MIT License](LICENSE) © 2026 Efrain
