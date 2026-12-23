# Oh-My-DSH

**中文** | [English](README.en.md)

Oh-My-DSH 是 [Oh My Pi](https://github.com/can1357/oh-my-pi)（19.8.2）的非官方 DeepSeek Harness（DSH）原生插件。它在 DSH 托管的 Bun 子进程中直接运行 Oh My Pi SDK 主会话，保留 Oh My Pi 的工具循环、提示体系与上下文压缩，同时把工具调用与会话权限接入 DSH 审批和沙箱管线（并非外调 `omp` CLI）。

> **0.7.0** 新增按会话确认的 Todo 和返图同步（默认关闭）及自动压缩诊断。升级后运行 `/omp-status` 核对版本。已有独立路由见[高级参考](#高级参考按需展开)。

## 它能做什么，和 `dsh-full-freehand` 怎么选？

- **适合选 Oh-My-DSH**：想在 DSH 里直接用完整的 **Oh My Pi 19.8.2 原生主循环、系统提示与工具体系**（代码读写、编辑、检索、终端、子任务、对话树分支、OMP 上下文摘要等），并且希望沿用 DSH 里已配置好的模型与权限审批。
- **适合选 [dsh-full-freehand](https://github.com/LanS10t/dsh-full-freehand)**：更看重 **Microsoft FreeHand 的运行循环与可编辑对话记录（`transcript.json`）**，或需要切换到微软原版纯 Bash 模式。
- 两者可以装在同一个 DSH profile 里并存，新建会话时按需切换预设即可。

## 安装与第一次使用

### 环境与安装依赖（首次安装）

- **DeepSeek Harness**：已安装 DSH Desktop 及其随附 CLI `resources\runtime\cli\bin\dsh.cmd`（本地验证环境：Windows x64、DSH `0.3.0-rc.4`）
- **Node.js** `>= 22`
- **Bun** `>= 1.4.4`（可执行文件须在宿主环境可发现；找不到时可在 `OHMYDSH_BUN` 中填 `bun.exe` / `bun` 的绝对路径）
- **依赖获取**：裸 `.tgz` 不含依赖树，首次安装需要可访问 npm（或批准的内网镜像），或提前备妥依赖，不支持无缓存裸包全离线安装。

### 1. 安装插件

先保存工作并完全退出目标宿主。用随附 CLI 安装或从相同 Git 来源升级。Desktop rc.4 用 `desktop`，独立 Web 用 `web`，CLI 可用 `headless` 或 `sdk-preset`。升级前备份并记下原提交号，不要热替换运行中的插件。

```powershell
# $dsh：DSH Desktop 随附 CLI 的绝对路径（如已在 PATH 中可直接用 dsh.cmd）
$dsh = '<DSH Desktop 安装目录>\resources\runtime\cli\bin\dsh.cmd'
& $dsh plugin --profile desktop add github:LanS10t/Oh-My-DSH --ignore-scripts
```

> 安装后请**重启对应的 DSH 宿主实例**并新建会话，确保插件生效。

### 2. 开启第一个会话

1. 重启后打开 DSH Desktop 或独立 Web，点**新建会话**，选择可信工作区。
2. 在输入框上方的「标准模式」菜单选择 **Oh-My-DSH**（预设 ID 为 `ohmydsh`），它是预设，不是模型。
3. 保留右下角的模型，或点模型名 →「模型」选择 DSH 已配置的模型。不需要另启插件 provider 或重复填写 API Key。换预设请新建会话。
4. 输入 `/omp-` 可见中文指令。先发下列命令查看帮助；空白页可能要发第一条普通消息后才显示指令回执。再用 `/omp-status` 检查沙箱和运行时。

```text
/omp-help
```

也可以在只读模式下试一个简单任务，例如：`读取 README.md，列出安装和常用命令`。

> **安全提醒**：跨敏感项目、换供应商或跨信任域时，请使用独立 `DSH_HOME` 与工作区，并**新建会话**；不要把旧会话 ID 直接续接到不同模型或预设上。

## 模型管理：默认跟随、一键导入与单独细调

### 默认跟随 vs. 一键导入

| 方式 | 行为 | 适用场景 |
|---|---|---|
| **默认跟随 DSH 模型** | 直接沿用当前 DSH 会话选中的模型；你在 DSH 切换模型时，Oh-My-DSH 自动跟随。 | 日常使用，零额外配置。 |
| **一键导入并固定引用**（`/omp-import`） | 将当前 DSH 会话所选模型的引用固定下来（仅保存引用，**不保存原始凭据**），后续即使 DSH 外层切换默认模型，也按你的选择运行。 | 想为 Oh-My-DSH 固定常用主力模型，或做单独覆盖。 |

- **查看可用模型列表**：`/omp-models`
- **持久覆盖主模型**：`/omp-model provider/model`。宿主选择器仍显示 DSH 自己的选择；看 `/omp-settings` 确认实际模型。
- **恢复跟随 DSH 当前模型**：`/omp-follow`，也会移除推理、温度和输出上限覆盖。其他设置按键重置。
- **生效范围**：同一 DSH_HOME 的本插件、同一 profile，下一轮生效。改变模型、权限或运行参数会重建内核；主模型按 provider/model 分开续接，不跨路由搬运历史。DSH 不向插件公开账号身份，同一路由换账号请使用新会话和独立 HOME。若指定子任务模型，任务内容将交给相应提供商。

> 协议转换与鉴权继续由 DSH 对应的原模型提供商负责；插件不保存、不导出你的原始 API Key。配置按插件及 profile 隔离；切换模型时建议分开续接，避免把旧对话历史发给不期望的供应商。

## 同步 Todo 和读取的图片到 DSH 历史

**默认关闭。** 关闭时，OMP 仍可在授权范围内执行工具并将结果交给模型；DSH 不额外生成这些工具卡。用户自己上传的图片不受此开关控制。

1. 先正常对话一轮，再发送 `/omp-sync`。展开回执，阅读说明。**开启后，续聊、换模型或导出可能包含同步内容，包括图片中的敏感信息。**
2. 若接受，在同一会话输入回执中的 `/omp-sync on <六位数字>`，用当次数字替换占位符。只发 `on` 不能开启。仅当前会话生效，重启或换模型后仍保留，其他新会话默认关闭。
3. 只同步开启后获批、成功的顶层 Todo 状态与 `read` 实际返回的图片，不追溯、不另读文件、不重复执行。只显示序号和状态，不附任务标题、源路径或无关正文。拒绝或中止时不提交该批卡片；这不撤销已有操作。
4. `/omp-sync off` 停止新增，**不删除**已存的 DSH 历史或附件。会话 ZIP 可含图片，Markdown 可只有图片占位。

在聊天中展开「已完成 → 工具组 → todo」查看状态。`read` 可能显示「读取 {}」和附件 JSON；看实图请点「轨迹 → 工具 read → 结果 → 图片」。rc.4 有时将不同轮的工具集中显示在第 1 轮，**以聊天轮次为准**。

## 上下文压缩与恢复默认

Oh-My-DSH 维护 Oh My Pi 自身的上下文与对话树：

- **查看上下文占用与构成**：`/omp-context`。它和 `/omp-status` 会显示最近一次自动压缩结果。默认启用自动压缩，超过阈值不代表已提交；OMP 还会考虑历史估算和可裁切范围。固定开销超过阈值的 80% 时可提高阈值或减少常驻工具；压后空间仍不足时缩短单轮输入。无收益跳过、失败、取消都不等于生成了新摘要。失败时先检查模型服务，再按需手动压缩。
- **手动触发 OMP 摘要压缩**：`/omp-compact`（可附带保留重点，如 `/omp-compact 保留接口变更和未完成项`；可能发起一次模型请求，DSH 自身的 `/compact` 不能替代）
- **查看当前实际启用的工具**：`/omp-tools`
- **工具不是固定清单**：OMP 默认把部分工具（如 `ast_edit`、`debug`、`lsp`）挂载为 Bash 命令。`/omp-tools` 分列活跃、挂载与注册工具。`/omp-set tools.commands false` 改为独立声明，`/omp-reset tools.commands` 恢复。Web 有问答服务时默认开放 `ask`；SDK 客户端若实现问答可在启动前设置 `OHMYDSH_INTERACTIVE=1`。项目扩展、MCP 默认关闭。
- **语言服务**：`/omp-status` 查看可用条件；`/omp-set lsp.enabled false` 关闭，`/omp-reset lsp.enabled` 恢复继承。**Windows DSH 0.3.0-rc.4 只支持查状态，不会启动外部语言服务器**：沙箱报告 `partial`。普通读写不依赖 LSP。
- **压缩方法**：例如 `/omp-compact soft`；自动顺序用 `/omp-set compaction.methodOrder ["snapcompact","soft"]`。`/omp-settings 压缩` 查看选项。`thresholdTokens` 为正数时优先，`-1` 为自动；默认列表中的 `remote` 在宿主授权路径不可用，不能显式选择。会话太短时不会强制丢弃近期消息。

### 调整设置与恢复默认（短例）

所有可调选项都可以在会话里直接查看、修改和恢复，不需要手工改源码或 profile 文件：

```text
# 1. 查看当前配置入口（或按分组/键名过滤）
/omp-settings
/omp-settings compaction

# 2. 调低自动压缩触发阈值、临时关闭 grep 工具
/omp-set compaction.thresholdPercent 75
/omp-set grep.enabled false

# 3. 恢复单个键为默认值
/omp-reset grep.enabled
```

> 完整可调项（涵盖 OMP 19.8.2 门控工具、提示、压缩顺序与阈值、工具行为、子任务、循环与重试等）请在插件内运行 `/omp-settings` 查看。出于安全边界，插件**不开放**跨实例通信、宿主权限覆写、原始凭据、网络地址和 TUI 外观项。

## 常用命令速查

| 命令 | 说明 |
|---|---|
| `/omp-help` | 查看命令清单与基本用法 |
| `/omp-import` | 固定当前 DSH 模型引用（不复制凭据） |
| `/omp-models` | 列出可用模型 |
| `/omp-model provider/model` | 切换或覆盖当前使用的模型 |
| `/omp-follow` | 恢复默认跟随 DSH 当前模型 |
| `/omp-tools` | 查看实际生效的工具列表 |
| `/omp-sync` · `/omp-sync off` | 查看同步状态和确认说明 · 停止新增 |
| `/omp-context` | 查看当前上下文占用与最近一次自动压缩结果 |
| `/omp-compact [重点]` | 按 OMP 策略执行上下文摘要压缩 |
| `/omp-settings [分组或键]` | 查看当前生效的高级设置 |
| `/omp-set 键 JSON值` | 修改单个设置项（例如 `/omp-set compaction.thresholdPercent 75`） |
| `/omp-reset 键` | 将单个设置项恢复为默认值 |

> 完整命令（含会话树 `/omp-tree`、`/omp-branch`、任务/统计/审计等）以插件内 `/omp-help` 输出为准。

## 使用须知与限制

- **宿主与权限边界**：DSH 负责外层消息排队、沙箱与工具审批；受限模式下整个 Bun 引擎运行在 DSH 沙箱内。插件不是 Oh My Pi 完整 CLI/TUI 的 1:1 复刻，不提供 ACP/RPC、扩展市场或登录向导。
- **取消与停止**：中断任务不会回滚已经写入磁盘的文件；请依靠 Git 或备份恢复修改。
- **外部服务**：Windows 可能拒绝 DAP 等子进程管道，勿升权。LSP 不读项目定义、插件或本地可执行项，不自动下载、不做写后启动或全库检查。只接受宿主受限沙箱明确报告 `full`、逐次批准的指定文件请求；未知、`partial` 或全权限均拒绝启动。该 `full` 路径未在本机实测。
- **管理员选配**：仅在上述 `full` 环境，管理员可在启动 DSH 前将 `OHMYDSH_LSP` 设为 JSON 对象：`path` 为可写根和项目外可信独立服务的真实绝对路径，`sha256` 为已核准的 64 位十六进制摘要，`fileTypes` 如 `[".ts",".js"]`，可选 `stdio:true` 追加 `--stdio`。仅用已审核、不加载项目代码或插件、不下载依赖的自包含二进制文件；不接受脚本和链接。每次校验、单次调用后退出。`OHMYDSH_SDK` 的 `enableLsp:false` 优先于会话设置。
- **既有用户标识兼容**：原 `Ohmydsh` 的包名与预设 ID 仍为 `ohmydsh`，无需更改既有标识。

## 卸载

停掉正在运行的任务并退出对应 DSH 实例后执行（卸载只移除插件，**不会删除**你的 DSH 历史记录）：

```powershell
& $dsh plugin --profile desktop remove ohmydsh
```

---

## 高级参考（按需展开）

<details>
<summary><strong>旧版环境变量路由与离线安装</strong></summary>

- **0.5.0 公开版及显式环境路由兼容**：旧版（0.5.0）或兼容场景下，可通过 `OHMYDSH_MODEL`、`OHMYDSH_API_KEY`、`OHMYDSH_ROUTES`、`OHMYDSH_ROUTE` 走 `ohmydsh/omp` 显式路由，以及通过 `OHMYDSH_APPROVAL`、`OHMYDSH_BUN`、`OHMYDSH_STATE` 等环境变量控制。0.6.0 起推荐直接使用 DSH 已有模型与会话内 `/omp-*` 命令；旧显式环境路由仅作兼容保留。
- **内网镜像**：安装时可追加 `--registry=<批准的 npm 镜像地址>`。
- **断网准备**：联网机在同平台、独立的包目录解开 `.tgz`，确认 `package.json` 和 `npm-shrinkwrap.json` 在 `package` 内。在该目录用隔离 npm 缓存运行 `npm --prefix . ci --ignore-scripts --no-audit --no-fund`，核对 `npm --prefix . root` 及四项 `@oh-my-pi` 直接依赖均为 `19.8.2`。经许可将这个依赖齐备的目录置于目标机长期可读位置，改用 `& $dsh plugin --profile web add <package目录绝对路径> --offline --ignore-scripts`，重启后运行 `/omp-status`。目录链接安装后不要移走目录；不要拷贝个人缓存或凭据。
- **从源码本地构建**：克隆仓库后在仓库根目录依次执行 `npm ci --ignore-scripts`、`npm test`、`npm run build`，在 `dist/` 下获取 `.tgz` 与 `.sha256`，再用 `dsh plugin --profile <profile> add <tgz绝对路径> --ignore-scripts` 安装。
- **更多细节**：上游固定提交与加载期校验见 [UPSTREAM.md](UPSTREAM.md)，功能与测试覆盖矩阵见 [MATRIX.md](MATRIX.md)。

</details>

## 许可与归属

- **自有部分**：本仓库中由 LanS10t 拥有版权或获准重新授权的 Oh-My-DSH 原创内容采用 [MIT + NO CLAUDE License（MITNC-1.0）](LICENSE)（SPDX：`LicenseRef-MITNC-1.0`）。这是源码可见许可，不是普通 MIT，也不是 OSI 认可的开源许可。第 2 条排除 Anthropic 等指定主体，但不限制独立用户为自己的非 Anthropic 目的选择工具或服务。
- **既有授权与上游**：此前按 MIT 分发的副本（包括[变更前的源码](https://github.com/LanS10t/Oh-My-DSH/tree/b970ef0af4f682d3606f7c1994536905fea2634b)）仍保留原 MIT 授权。插件中用于匹配 [Oh My Pi v19.8.2](https://github.com/can1357/oh-my-pi/releases/tag/v19.8.2) 固定模块的上游源码片段继续适用 [MIT 许可及版权声明](LICENSE-MIT)；其他第三方依赖（独立安装，不随包捆绑）沿用各自许可，不提供 `google-ai-ultra` OAuth 登录。完整归属见 [NOTICE](NOTICE) 与 [UPSTREAM.md](UPSTREAM.md)。
- **声明**：本项目与 Oh My Pi、DeepSeek 官方无隶属关系；DeepSeek Harness 由用户自行安装。
