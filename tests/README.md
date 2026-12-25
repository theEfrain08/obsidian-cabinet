# Cabinet 测试指南

## 运行测试

在仓库根目录安装依赖后执行以下命令。冒烟测试会直接加载 `dist/` 中的插件，修改运行时代码后要重新构建。

```sh
pnpm build:release
pnpm check
pnpm test
pnpm verify:release
```

调试时可以按文件或行为筛选。例如以下命令分别检查记录写回、工作台中的受保护字段，以及系统验证后的窗口焦点。

```sh
pnpm exec vitest run tests/markdown.test.ts
pnpm exec vitest run tests/workbench/protected-fields.test.tsx
pnpm exec vitest run tests/workbench -t 'originating window|regains focus'
```

## 用例放在哪里

用例名称写明触发条件和可观察的结果。修复缺陷时，优先在能复现问题的最小范围添加回归用例。

| 改动范围                               | 测试入口                                                                                                                                                                                                                 |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 字段、模板、检索、视图和表单状态       | [记录](records.test.ts)、[预设](presets.test.ts)、[视图](views.test.ts)、[表单](record-form.test.ts)                                                                                                                     |
| 文件格式、无损写回、外部修改与版本检查 | [Markdown](markdown.test.ts)、[数据目录](directory.test.ts)                                                                                                                                                              |
| 本机授权、查看验证与动态码             | [字段保护](protection.test.ts)、[系统验证](system-auth.test.ts)、[TOTP](totp.test.ts)                                                                                                                                    |
| 用户操作与多面板交互                   | [记录编辑](workbench/records.test.tsx)、[配置管理](workbench/configuration.test.tsx)、[查看与复制](workbench/protected-fields.test.tsx)、[视图](workbench/views.test.tsx)、[工作台状态与设置](workbench/status.test.tsx) |
| 语言跟随、切换和格式化                 | [国际化](i18n.test.ts)                                                                                                                                                                                                   |
| 三文件交付、样式隔离、离线加载与卸载   | [发行包](smoke/bundle.test.ts)                                                                                                                                                                                           |

### 测试数据

- [示例记录](fixtures/examples/records/7f3a9c2d84b6.md) 使用[模板配置](fixtures/examples/_config/schema.json)中的 `t2`，也出现在[云服务视图](fixtures/examples/_config/views.json)中。它的密文是占位符。这三个文件供[解析测试](fixtures/examples.ts)使用，缺少挂载目录所需的密钥和设置。
- 需要读写时，用 [Obsidian 替身](fixtures/obsidian-stub.ts) 创建内存仓库和独立的 SecretStorage，再用 `initializeDataDirectory` 初始化目录。只用虚构的记录和凭证。通过[工作台辅助函数](workbench/fixtures.ts)打开面板，在测试结束后清理窗口状态。
- 并发测试用 [`createDeferred`](fixtures/plugin.ts) 暂停读取或提交，触发外部编辑、锁定或切换目录后再放行。核对磁盘内容、当前视图和迟到的操作结果，避免用固定延时猜测执行顺序。

### 性能

`pnpm bench` 使用 5,050 条合成记录。先检查启动和确认已有目录的写入次数均为零、单条修改只重建对应记录的索引、增量更新与全量读取结果一致。比较速度时，在同一台机器上多次运行，记录中位数和第 95 百分位。

## Obsidian 实机检查

涉及宿主、系统验证或发布兼容性时，在测试仓库中用独立的合成数据目录验证。记录插件、Obsidian 和操作系统版本，区分通过、失败和未测。日志和截图中不要包含凭证、密码、种子或动态码。

- [ ] **离线安装与重启** 仅安装发行三文件。通过命令和侧栏打开工作台，创建记录、检索并打开原笔记。重启 Obsidian 后确认目录和本机授权保留，查看会话已锁定。卸载后检查命令、面板和弹层均已清理。
- [ ] **写回与冲突** 只改备注，核对 `9007199254740993`、带前导零的文本、未知属性、密文和正文保持原值。编辑期间从外部修改同一字段，确认保存提示冲突且不覆盖外部改动。切换目录后旧草稿和弹窗应消失。
- [ ] **系统验证与焦点** 在 macOS 上分别尝试 Touch ID、登录密码、取消和超时。系统提示造成一次失焦后，只有原窗口恢复焦点且原操作仍有效，才能显示或复制。切换记录、关闭面板或锁定后，迟到的成功回调不得交付内容。自动化只模拟原生桥接，无法验证系统弹窗或实际焦点时序。
- [ ] **多面板与剪贴板** 同一目录的面板共享查看会话，各自控制显示。失焦时收起明文，返回时不自动展开。锁定或关闭最后一个面板后应重新验证。设置页查看恢复凭证需单独验证。用测试剪贴板核对 TOTP 只交付当前动态码，取消后剪贴板保持原值。
- [ ] **换机与格式兼容** 在未授权设备上打开完整目录副本，确认需要独立恢复凭证。区分系统验证暂时失败与设备明确不支持，后者恢复授权后可选择保留或关闭验证。在副本中分别模拟过新的配置、记录和密文版本，确认停止写入并指出相关文件。
- [ ] **桌面兼容性** 覆盖 [manifest](../manifest.json) 声明的最低版本、无指纹设备、Windows 和 Linux。检查同窗双面板与独立窗口之间的迁移、原生图标选择、浅色与深色主题、窄面板、第三方主题、键盘与读屏操作。长表在中段和末尾滚动时检查可变行高、选中项和列宽。

结束后恢复原来的目录和设置，只清理本次创建的合成数据与相应的本机授权。
