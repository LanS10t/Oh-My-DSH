# Git 市场维护

[社区目录](https://awesome-dsh-plugin.com/p/LanS10t/Oh-My-DSH/) 已收录 [LanS10t/Oh-My-DSH](https://github.com/LanS10t/Oh-My-DSH)。安装源是仓库根，不是 `dist/` 或 npm。保留包名、插件和预设 ID `ohmydsh`、`private: true`、`repository`、`dsh.bundle.patch` 和设置存储路径。不要再次投稿、发信或调用市场构建任务。

## 发版前

1. 从公开 `main` 取得上次发布的完整提交号，确认本地已有该对象。递增 `package.json` 的稳定版本，同步 `npm-shrinkwrap.json` 两处版本和 `/omp-status`，在提交中写清用户可见变化。先在独立仓库本地提交候选版。
2. 在仓库根运行 `node scripts/check-market.mjs <上次公开提交的完整 SHA>`。它只读取本地 Git 对象，检查 **HEAD** 的身份、入口、版本递增、锁文件和能否从该提交快进，不检查未提交文件，不联网。另按 [构建说明](README.md#高级参考按需展开) 测试并核对制品。不要把缓存、配置或凭据提交到仓库。
3. 用独立的测试 `DSH_HOME`、profile 和工作区，从候选 Git 提交安装，不链接开发目录，不借用 `node_modules`。确认旧版升级后预设和配置仍在，重启并新建会话，核对 `/omp-status` 与一次受审批的工具续轮。依赖和 Bun 要求见 [README](README.md)。

## 上线与用户更新

只有获授权的仓库维护者才将候选合入 `main`。合入前重新确认公开分支未移动；上线后复核公开清单和完整 SHA，在干净测试环境用 `dsh plugin --profile web add github:LanS10t/Oh-My-DSH --ignore-scripts` 复验目录安装。

**Windows 更新首选完全退出后同源安装。** 在 **dsh-market → 已安装** 检查更新，先记下原仓库、版本、锁定的完整提交号和 profile，保留原配置与会话。等任务结束后完全退出使用该 profile 的 Desktop、Web 和 CLI；只关对话窗口不够。使用同一 `DSH_HOME`，将下列占位内容换成已核实的公开提交号（Desktop rc.4 用 `desktop`，独立 Web 用 `web`）：

```powershell
dsh plugin --profile desktop add 'github:LanS10t/Oh-My-DSH#<新版40位SHA>' --ignore-scripts
```

重启后核对 `/omp-status`、原设置和历史；新任务另开会话。不要强制热更。Windows rc.4 上旧会话仍有 Bun 驻留时，pnpm 替换目录可能报 `EPERM`，自动回装也可能失败。若更新失败，等安装操作结束后检查实际版本；若原版缺失或损坏，完全退出对应宿主，把上面命令的 SHA 换成此前记录的旧版 SHA 重装，再检查原会话与审批。不要清空配置、删除安装目录或放宽权限。手动装的本地 `.tgz` 不自动转成 Git 源，请继续用新版包更新。

- [dsh-market 的 Git 判定](https://github.com/dsh-market/dsh-market/blob/be75b0522dad9c6d3e44f977c625500ab709954e/src/updates.ts#L1119-L1147)：默认分支和完整提交安装优先比较可读版本；同版新提交不算新版。版本不可判定时可能按提交差异提示，所以本地预检更严格。指定分支或标签跟随其引用。
- [目录更新说明](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/scripts/probe-updates.mjs) 由目录维护方定期抓取 Release 和提交，不控制 Git 版本发现。无需额外令牌或插件内更新器。
- [DSH 自定义索引](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/plugin-market.zh.md) 是另一条渠道；[社区生成的 index.json](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/scripts/lib/market-index.mjs) 不包含纯 Git 项。不要把它和 dsh-market 的目录混用。
