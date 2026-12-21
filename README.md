# Oh-My-DSH

Oh-My-DSH 是 [Oh My Pi](https://github.com/can1357/oh-my-pi)（19.8.2）的非官方 DeepSeek Harness（DSH）插件。它在 DSH 托管的 Bun 子进程中直接运行 Oh My Pi SDK 主会话，不把任务委派给 `omp` CLI。受限模式由 DSH 沙箱启动；工具调用经 DSH 权限检查并按配置审批，交互问答由宿主转发。

**已有用户**：原 Ohmydsh 的包名、预设 ID 和 provider ID 仍为 `ohmydsh`。无需更改 `ohmydsh/omp` 路由、`OHMYDSH_*` 环境变量、`/omp-*` 命令或迁移会话目录。Web 预设和模型分组现在显示为 **Oh-My-DSH**。

> **安全提醒**：处理敏感项目或切换供应商/身份时，新开终端，换全新的 `DSH_HOME` 和独立工作区，安装后**新建会话**，不要传旧 ID。同一 `DSH_HOME` 下即使换了 profile，宿主历史依然共享，不算安全边界。

## 开始前的准备

- Windows x64，已安装 **DSH Desktop 随附 CLI `0.3.0-rc.4`**（`rc.3` 有早期回归记录，其他构建不保证）、**Node.js ≥22**、**Bun ≥1.4.4** 和 **npm**（从源码构建另需 **Git**）。
- 使用普通继承权限的新目录；不要把 `DSH_HOME` 放进可写工作区或 `mkdir(0700)` 这类私有父目录下。
- 裸 `.tgz` 不含依赖树，**首次安装通常需要联网访问 npm 或批准的内网镜像**；完全断网见文末折叠的离线安装。

## 最短上手路径（Windows PowerShell）

### 可选：构建本地安装包（从 GitHub 直装可跳过）

```powershell
git clone https://github.com/LanS10t/Oh-My-DSH.git
if ($LASTEXITCODE) { throw '克隆失败' }
Set-Location .\Oh-My-DSH -ErrorAction Stop
npm.cmd ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org/
if ($LASTEXITCODE) { throw '依赖安装失败' }
npm.cmd test
if ($LASTEXITCODE) { throw '契约测试失败' }
npm.cmd run build
if ($LASTEXITCODE) { throw '打包失败' }
Set-Location .\dist -ErrorAction Stop
```

产物是 `ohmydsh-0.5.0.tgz` 和 `.sha256`。继续在 `dist` 目录操作（单看包内说明：`tar -xOf .\ohmydsh-0.5.0.tgz package/README.md`）。

### 1. 安装到隔离环境并体检（无需模型密钥）

默认从 GitHub 直装。若使用上一步的本地包，将 `$pkg` 赋值行替换为 `$pkg = (Resolve-Path '.\ohmydsh-0.5.0.tgz').Path`，用 `Get-FileHash $pkg -Algorithm SHA256` 核对摘要。若 `dsh.cmd` 不在 PATH 里，按提示输入其绝对路径。记下打印出的 `DSH_HOME`，之后续接和卸载都要用同一目录。

```powershell
$dsh = (Get-Command dsh.cmd -ErrorAction SilentlyContinue).Source
if (!$dsh) { $dsh = Read-Host 'Desktop 安装目录下 resources\runtime\cli\bin\dsh.cmd 的绝对路径' }
if (!(Test-Path -LiteralPath $dsh -PathType Leaf)) { throw '未找到 dsh.cmd' }
$env:DSH_CLI = (Resolve-Path -LiteralPath $dsh).Path
$env:DSH_HOME = Join-Path $env:LOCALAPPDATA ('Oh-My-DSH-' + [guid]::NewGuid())
$env:DSH_HOME
$pkg = 'github:LanS10t/Oh-My-DSH'
& $dsh plugin --profile headless add $pkg --registry=https://registry.npmjs.org/ --ignore-scripts
if ($LASTEXITCODE) { throw '安装失败，请检查网络或参阅文末离线安装' }
& $dsh headless /omp-status
```

看到 `Oh-My-DSH 0.5.0 · 已加载 · Oh My Pi 19.8.2`、**Bun 版本**和 **`沙箱、工作区和 OMP SDK 检查通过`** 即为正常；此时提示缺模型和密钥属于预期行为。找不到 Bun 时，把 `$env:OHMYDSH_BUN` 设为可信 `bun.exe` 的绝对路径（不是 `.cmd`）。终端变量不会自动传给已运行的 Desktop 实例。

### 2. 配置模型和密钥

下例使用 Oh My Pi 内置目录中的 DeepSeek 路由，不读取你原有 OMP 密钥库。切勿把密钥写进命令参数、模型 JSON、Git 或截图。

```powershell
$env:OHMYDSH_MODEL = 'deepseek/deepseek-v4-flash'
$env:OHMYDSH_API_KEY = [System.Net.NetworkCredential]::new('', (Read-Host '模型 API Key' -AsSecureString)).Password
& $dsh headless /omp-status
```

「配置已就绪，尚未联网验证」不代表远端鉴权已通过。企业网关需按网关规定安装所需 DSH 插件并填对协议，不要把网关密钥发给官方路由。

### 3. 跑第一个任务

切到可信项目根目录，先用只读模式试一次：

```powershell
& $dsh headless --permission-mode read-only '读取 README.md，列出安装和测试命令，标注来源行号。'
```

答案在 stdout，进度在 stderr（只显示会话 ID、工具名、状态和折叠字节数，不打参数和全文）。加 `--json` 保留逐行事件；重定向时可用 `$env:OHMYDSH_PROGRESS='1'` 打开进度、`'0'` 静默。模型本身可能复述文件内容，别拿敏感目录练手。

## 常用操作与停用

- **常用命令**：`/omp-status`（体检）、`/omp-help`（或 `/help`、`/omp`）、`/omp-models`、`/omp-audit`（最近 30 条工具记录）不请求模型；`/omp-tools`、`/omp-skills`、`/omp-reload`（仅刷新技能）、`/omp-jobs`、`/omp-todo`、`/omp-stats`、`/omp-context`、`/omp-copy`、`/omp-export`（含系统提示，勿公开）、`/omp-tree`、`/omp-branch ID`（只切 OMP 对话游标，不回滚文件）、`/omp-name [名称]`、`/omp-thinking [等级]` 需本地配置有效；`/omp-compact [重点]` 由 OMP 摘要压缩（可能请求模型，DSH 的 `/compact` 不能替代）。
- **取消**：交互终端按 `Ctrl+C`，插件调用宿主取消，3 秒未退出则终止工作进程；**不回滚已写入文件**，强杀或直接关终端可能丢当前轮。
- **续接与重启**：在原工作区、`DSH_HOME`、profile、模型下用 `--session-id $id` 续接，先查 `/omp-status` 和 `/omp-audit`。额外审批规则只增不减；`headless` 不自动沿用全权限；`0.1`/`0.2` 旧 ID 勿直接交给 `0.5.0`。退出、换配置或每次新开 `headless` 都是冷启动，内存变量、在途流和运行中作业不复活（会提示 `ODSH_RECOVERY`）。快照每类产物（`local://`、`agent://`）最多 256 个文件 / 16 MiB，不跟随链接；只读模式不恢复磁盘文件（读已发布子结果会提示 `ODSH_UNLOADED`）。读旧记录不会重启子任务，`idle` 是活体空闲、`parked` 仅有记录，DSH 分支不会自动导入父会话 OMP 快照。
- **停用与卸载**：关掉专用终端即可临时停用。彻底卸载（只移除插件，**不删 DSH 历史**）：

```powershell
& $dsh plugin --profile headless remove ohmydsh
Remove-Item Env:OHMYDSH_API_KEY -ErrorAction SilentlyContinue
```

## 安全、限制与许可

- **权限与审批**：受限模式下整个 Bun 引擎跑在 DSH 沙箱里，启动失败不降级。直接调用、挂载命令和 JS `tool.*` 分别按实际工具名进 DSH 管线（Windows 下 `bash` 另过 `pwsh`，`todo` 另过 `todo_write`，`write agent://...` 另过 `task`）；不注册 `ohmydsh_execute`。额外审批设 `$env:OHMYDSH_APPROVAL='["*"]'`，`headless` 无交互审批人默认拒绝。被拒或被阻止返回非零和 `OHMYDSH_DENIED`；执行后拦截不能撤回已落盘的写入。
- **隔离边界**：Windows ACL 只是部分文件写隔离，不是网络、读取或任意代码隔离。实测同一 `DSH_HOME` 下若目标 profile 未加载 Oh-My-DSH，显式续接旧 ID 会把历史文字发给其他供应商。项目扩展、MCP 和 LSP 默认关闭，仅在审查后设 `$env:OHMYDSH_TRUSTED='true'`。
- **已知限制**：不是 Oh My Pi TUI 的 1:1 复刻，无 ACP/RPC、市场、登录向导或音视频解码；当前 Windows x64 受限 Bun 下需输出管道的子进程（如 `debug` 的 DAP 和 `lsp`）报 `EPERM`，勿改 ACL 或升权绕过。`0.5.0` 未实测真实模型质量、Desktop GUI 或真实云账户，详见 [MATRIX.md](MATRIX.md)。
- **自有部分**：本版中 LanS10t 拥有版权或获准重新授权的 Oh-My-DSH 原创内容采用 [MIT + NO CLAUDE License（MITNC-1.0）](LICENSE)（`LicenseRef-MITNC-1.0`）。这是源码可见许可，不是普通 MIT，也不是 OSI 认可的开源许可。第 2 条排除 Anthropic 等指定主体，不禁止独立用户为自己的非 Anthropic 目的选择工具或服务。
- **既有授权与上游**：此前按 MIT 分发的副本（包括[变更前的源码](https://github.com/LanS10t/Oh-My-DSH/tree/b970ef0af4f682d3606f7c1994536905fea2634b)）仍按 MIT 授权。插件中用于匹配 Oh My Pi 四个模块的上游源码片段仍适用 [MIT 原文及版权声明](LICENSE-MIT)，其他第三方内容沿用各自许可。详见 [NOTICE](NOTICE) 和 [UPSTREAM.md](UPSTREAM.md)。
- **分发**：`private: true` 仅用于防误发到 npm，不影响本地打包安装。DSH、Oh My Pi SDK 和原生组件独立安装，不随包分发依赖树或 `google-ai-ultra` OAuth；插件仅在 Bun 加载期校验并拦截上游四个固定模块（不改 `node_modules`）。

---

<details>
<summary><strong>内网镜像与完全离线安装</strong></summary>

四个直接依赖（`pi-agent-core`、`pi-ai`、`pi-coding-agent`、`pi-utils`）锁定 `19.8.2`，`npm-shrinkwrap.json` 共 67 项（Windows x64 本机安装 62 项，含 `@oh-my-pi/pi-natives-win32-x64@19.8.2`）。`ERR_PNPM_NO_OFFLINE_META` 表示 pnpm 缺元数据；npm 与 pnpm 缓存不能互换，勿给裸 `.tgz` 加 `--offline`。

- **内网镜像**：把安装命令里的 `--registry` 换成批准的 npm 镜像。
- **完全断网**：此处 `$pkg` 须为上面构建的本地 `.tgz` 绝对路径。先在同平台、同架构、同 npm 主版本的受控准备机（临时独立用户环境与全新空 `--cache`，不复制个人 `.npmrc`）校验摘要并解包，按下方脚本做前缀检查后，**仅此一步**去掉 `--offline` 运行 `npm.cmd --prefix $bundle ci --cache $cache --ignore-scripts --no-audit --no-fund`（按需加 `--registry`）。再用第二份全新解包目录和同一缓存走下方离线步骤核验。目标机装好后**不要移动或删除** `package` 目录：

```powershell
$cache = Read-Host '预置专用 npm 缓存的绝对路径'
$stage = Join-Path $env:LOCALAPPDATA ('Oh-My-DSH-Offline-' + [guid]::NewGuid())
New-Item -ItemType Directory $stage | Out-Null
tar -xzf $pkg -C $stage
if ($LASTEXITCODE) { throw '解包失败' }
$bundle = Join-Path $stage 'package'
if (!(Test-Path (Join-Path $bundle 'package.json')) -or !(Test-Path (Join-Path $bundle 'npm-shrinkwrap.json'))) { throw '缺少清单' }
if ((Get-Content (Join-Path $bundle 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).name -ne 'ohmydsh') { throw '不是目标包' }
Push-Location $bundle
try {
  if ((npm.cmd --prefix $bundle prefix) -ne (Resolve-Path $bundle).Path) { throw '前缀不符' }
  npm.cmd --prefix $bundle ci --cache $cache --offline --ignore-scripts --no-audit --no-fund
  if ($LASTEXITCODE) { throw '依赖未备齐' }
  npm.cmd --prefix $bundle ls --offline --depth=0
  if ($LASTEXITCODE) { throw '核对四个 OMP 直接依赖版本' }
} finally { Pop-Location }
& $dsh plugin --profile headless add $bundle --offline --ignore-scripts
if ($LASTEXITCODE) { throw '离线安装失败' }
& $dsh headless --permission-mode read-only /omp-status
```

`web`、`sdk`、`sdk-preset` 同样使用 `$bundle --offline --ignore-scripts`；卸载 `remove` 不加 `--offline`。

</details>

<details>
<summary><strong>常驻会话（sdk）、与标准模式并存（sdk-preset / Web）与客户端示例</strong></summary>

- **并存安装**（`$free` 为你另行核验的 `dsh-full-freehand` 本地包，不用就省掉该行）：

```powershell
& $dsh plugin --profile sdk-preset add $pkg --ignore-scripts
& $dsh plugin --profile sdk-preset add $free --ignore-scripts
& $dsh sdk-preset --dump-config | Select-String 'preset-standard|preset-ohmydsh|preset-dsh-full-freehand'
```

  **Web 入口**（基于 0.3.0 Web 菜单实测，Desktop GUI 未单独验证）：另装 `& $dsh plugin --profile web add $pkg --ignore-scripts`，启动 `& $dsh web --host 127.0.0.1 --port 0 --no-open`。新建会话时，在输入框上方「标准模式」菜单选 **Oh-My-DSH**，再点右下角模型按钮在 **Oh-My-DSH** 分组选已配置模型（显示名来自模型 `name`），最后发 `/omp-status` 核对。卸载 Web 插件执行 `& $dsh plugin --profile web remove ohmydsh`；卸载 `sdk-preset` 中的插件则用 `& $dsh plugin --profile sdk-preset remove ohmydsh`。
  如需将 `sdk-preset` 默认预设改为 Oh-My-DSH，将以下内容写入 `omp-preset.yml` 并以 `--patch <绝对路径>` 启动：

```yaml
- id: agent-preset-registry
  config:
    default: ohmydsh
```

- **常驻 `sdk` 与自带终端示例**：`& $dsh plugin --profile sdk add $pkg --registry=https://registry.npmjs.org/ --ignore-scripts` 后，切到可信工作区运行（`src/console.mjs` 会自动设 `OHMYDSH_INTERACTIVE=1`，末尾附 ID 可只读续接，`/exit` 退出；仅确认审批说明后再输 `yes`）：

```powershell
$env:DSH_CLI = $dsh
$env:OHMYDSH_APPROVAL = '["write","edit","bash","eval"]'
$client = Join-Path $env:DSH_HOME 'profiles\sdk\node_modules\ohmydsh\src\console.mjs'
node $client
```

  `src/console.mjs` 在 ConPTY 中实测的脱敏摘录（合成数据，第一次拒绝、第二次批准）：

```text
DSH sdk · session-… · /omp-help 查看操作 · /exit 退出
DSH > ask me
Select color
  1. Red
  2. Blue
  3. Other (type your own)
输入选项序号，留空取消：2
selected-blue
DSH > write sample
审批 · write
Oh My Pi: write {"path":"human-write.txt","content":"accepted","file_path":"human-write.txt"}
仅允许此调用一次？输入 yes 确认，其他输入拒绝：no
OHMYDSH_DENIED: 1 次工具请求未获准或结果被阻止；请核对 /omp-status 和已发生的操作。
DSH > write again
审批 · write
Oh My Pi: write {"path":"human-write.txt","content":"accepted","file_path":"human-write.txt"}
仅允许此调用一次？输入 yes 确认，其他输入拒绝：yes
approved
```

- **最小 JSON-RPC 示例**（启动 `& $dsh sdk`，逐条等响应再发下一条；续接先发 `session/resume` 并带 `permissionMode: "read-only"`）：

```jsonl
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"cwd":"<可信工作区绝对路径>","provider":"ohmydsh","model":"omp","approvalRequests":true,"capabilities":{"userQuestions":true}}}
{"jsonrpc":"2.0","id":2,"method":"session/prompt","params":{"sessionId":"session-local","contentBlocks":[{"type":"text","text":"/omp-tools"}]}}
{"jsonrpc":"2.0","id":3,"method":"session/wait","params":{"sessionId":"session-local"}}
{"jsonrpc":"2.0","id":4,"method":"shutdown","params":{}}
```

</details>

<details>
<summary><strong>环境变量与常见报错</strong></summary>

| 变量 | 用法 |
|---|---|
| `OHMYDSH_MODEL` / `OHMYDSH_API_KEY` | OMP 目录 `provider/id` 或不含密钥的自定义模型 JSON（需填全 `provider`/`id`/`name`/`api`/`baseUrl`/`input`/`reasoning`/`contextWindow`/`maxTokens`/`cost` 及必要 `compat`）；默认路由密钥只放当前终端。 |
| `OHMYDSH_ROUTES` / `OHMYDSH_ROUTE` | 多路由 JSON，如 `{"work":{"model":"deepseek/deepseek-v4-flash","keyEnv":"OHMYDSH_KEY_WORK"}}`（路由名禁叫 `omp`，`keyEnv` 须为 `OHMYDSH_API_KEY` 或 `OHMYDSH_KEY_名称`）。换路由/模型/密钥分开 OMP 快照，但 DSH 历史和工作区仍共享。 |
| `OHMYDSH_APPROVAL` | 额外需审批的工具 JSON 数组，如 `'["*"]'` 或 `'["write","edit","bash"]'`；按会话只增不减。 |
| `OHMYDSH_THINKING` | 目标模型支持的思考等级（如 `high`）。 |
| `OHMYDSH_SETTINGS` | OMP 设置 JSON 对象；固定关闭 `task.crossInstance`、`task.workerThreads`（`0`）、`task.speculativeLaunch`、`mcp.shared`、`lsp.shared`。 |
| `OHMYDSH_SDK` | SDK 选项 JSON（如 `toolNames`、`restrictToolNames`、`appendSystemPrompt` 等）；可选互斥的 `"planReview": true`（启用 `propose`）或 `"guidedGoal": true`（启用 `goal`），不扩大 `restrictToolNames`。 |
| `OHMYDSH_TRUSTED` / `OHMYDSH_INTERACTIVE` / `OHMYDSH_PROGRESS` | 扩展/MCP/LSP 开关（默认关，审查后设 `'true'`）；向 SDK 转发 `ask` 设为 `'1'`；重定向进度开关（`'1'`/`'0'`）。 |
| `OHMYDSH_BUN` / `OHMYDSH_STATE` / `DSH_HOME` / `DSH_CLI` | 原生 `bun.exe` 绝对路径、自定义快照目录（不自动迁移旧会话）、独立 DSH 目录与 `dsh.cmd` 绝对路径。 |

常见报错：`Unknown OMP model` 核对大小写及 OMP 19.8.2 目录；`401`/`403` 核对地址与网关插件；找不到插件用 `& $dsh plugin --profile headless why ohmydsh`；`ODSH_WORKSPACE`/`ODSH_PROFILE` 常见于私有父目录 ACL（换普通继承权限新目录重装）；`ODSH_PRESET`/`ODSH_PROFILE_BINDING`/`ODSH_WORKSPACE_BINDING` 回到原配置先查审计，勿删绑定；`ODSH_COMPACTION` 改用 `/omp-compact`；`MODEL_SWITCH_COMPACTION_FAILED` 检查目标 `contextWindow` 与输出预留，先切回原模型。

</details>

<details>
<summary><strong>从源码运行复验测试</strong></summary>

需本地 OMP 依赖、Node 22+、Bun、npm、DSH（进程树验收另需 64 位 Python 3.13+ 和 `tar`）。设 `$env:OHMYDSH_FREEHAND_TGZ` 才跑 FreeHand 共存对照。

```powershell
if (!$env:DSH_CLI) { $env:DSH_CLI = Read-Host '可信 dsh.cmd 的绝对路径' }
$env:OHMYDSH_BUN = (Get-Command bun.exe -ErrorAction Stop).Source
$prefix = (Resolve-Path .).Path
if ((npm.cmd --prefix $prefix prefix) -ne $prefix) { throw 'npm 根目录不匹配' }
npm.cmd --prefix $prefix test
npm.cmd --prefix $prefix run build
npm.cmd --prefix $prefix run test:tools
npm.cmd --prefix $prefix run test:journey
npm.cmd --prefix $prefix run test:host
Get-FileHash .\dist\ohmydsh-0.5.0.tgz -Algorithm SHA256
```

覆盖范围与历史记录见 [MATRIX.md](MATRIX.md)，上游固定提交与加载期校验见 [UPSTREAM.md](UPSTREAM.md)。

</details>
