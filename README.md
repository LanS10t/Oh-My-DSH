# Ohmydsh 0.5.0

在 **DeepSeek Harness** 内运行 Oh My Pi 19.8.2。`headless` 适合一次性任务；`sdk` 提供驻留会话；`sdk-preset` 允许与标准、FreeHand 预设同装并按新会话选择。DSH 负责会话、权限、审批和受管进程；OMP SDK 负责模型协议、工具、子代理与压缩。尚非全量 1:1，详见 [矩阵](MATRIX.md)。

本项目是独立适配器，采用 [MIT 许可](LICENSE)。DeepSeek Harness 需另行安装；依赖与第三方条款见 [NOTICE](NOTICE) 和 [上游说明](UPSTREAM.md)。仓库只发布源码，`private: true` 用于防止误发到 npm，不影响本地打包和安装。

**敏感任务先隔离**：开新终端，指定全新的 `DSH_HOME`，切到独立工作区，再安装并新建会话，不传旧 ID。卸载只移除插件，不删除 DSH 历史。同一 HOME 下即使换 profile，主动续接旧 ID 也可能将旧用户文字和助手回答发给其他供应商。

## 从源码构建（Windows PowerShell）

准备 Git、Node.js 22+ 和 npm。建议在普通用户可访问的新目录中操作。构建和契约测试无需 DSH 或模型密钥。

```powershell
git clone https://github.com/LanS10t/Ohmydsh.git
if ($LASTEXITCODE) { throw '克隆失败' }
Set-Location .\Ohmydsh -ErrorAction Stop
npm.cmd ci --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org/
if ($LASTEXITCODE) { throw '依赖安装失败' }
npm.cmd test
if ($LASTEXITCODE) { throw '契约测试失败' }
npm.cmd run build
if ($LASTEXITCODE) { throw '打包失败' }
Set-Location .\dist -ErrorAction Stop
```

产物是 `ohmydsh-0.5.0.tgz` 和对应的 `.sha256` 文件。继续在 `dist` 目录执行下方命令。

## 三步开始（Windows PowerShell）

目标为 Windows x64 **DSH Desktop 随附 CLI 0.3.0-rc.4**、Node ≥22、Bun ≥1.4.4。rc.3 有早期回归记录，不保证其它构建。**首次安装裸 tgz 通常要联网访问 npm 或内网镜像**；不含依赖树。请在 `ohmydsh-0.5.0.tgz` 所在目录开新终端，或从源码进入 `Ohmydsh\dist`。单文件看说明 `tar -xOf .\ohmydsh-0.5.0.tgz package/README.md`。断网用户在核对 SHA256 后使用下方离线流程，不要直接给裸 tgz 加 `--offline`。

**1. 安装，确认插件已加载**。这一步不需要模型密钥。请使用可信的 `dsh.cmd`，不在 PATH 时按提示输入绝对路径。记下新建的 `DSH_HOME`，之后续接和卸载都要用同一个目录。

```powershell
$dsh = (Get-Command dsh.cmd -ErrorAction SilentlyContinue).Source
if (!$dsh) { $dsh = Read-Host 'Desktop 安装目录下 resources\runtime\cli\bin\dsh.cmd 的绝对路径' }
if (!(Test-Path -LiteralPath $dsh -PathType Leaf)) { throw '未找到 dsh.cmd' }
$env:DSH_CLI = (Resolve-Path -LiteralPath $dsh).Path
& $dsh --version; node --version; bun.exe --version; npm.cmd --version
$env:DSH_HOME = Join-Path $env:LOCALAPPDATA ('Ohmydsh-' + [guid]::NewGuid())
$env:DSH_HOME
$pkg = (Resolve-Path '.\ohmydsh-0.5.0.tgz').Path
Get-FileHash $pkg -Algorithm SHA256
& $dsh plugin --profile headless add $pkg --registry=https://registry.npmjs.org/ --ignore-scripts
if ($LASTEXITCODE) { throw '安装失败，请检查网络或参阅离线安装说明' }
& $dsh headless /omp-status
& $dsh headless /omp-help
```

看到 `Ohmydsh 0.5.0 · 已加载` 后还须确认 Bun 版本和 SDK 检查通过。找不到运行时时在启动宿主前给 `OHMYDSH_BUN` 指定可信的 `bun.exe` 绝对路径，不是 `.cmd`。缺少模型和密钥的提示是正常的；`/help`、`/omp-help`、`/omp-status` 和未知 `/omp-…` 不请求模型。桌面进程须实际加载插件所在 profile，并能访问已选模型配置与 Bun；临时终端的变量不会自动传给已在运行的桌面实例。不要把预检通过当作已安装到 Desktop 或远程鉴权成功。

**内网和离线安装（替代上面的 `plugin add`）**

`@oh-my-pi/pi-agent-core`、`pi-ai`、`pi-coding-agent`、`pi-utils` 均锁定 `19.8.2`，还需递归依赖及对应平台的 `pi-natives` 二进制。Windows x64 实测 `npm-shrinkwrap.json` 的 67 项中本机安装 62 项，包括 `@oh-my-pi/pi-natives-win32-x64@19.8.2`。`ERR_PNPM_NO_OFFLINE_META` 表示 pnpm 缺少包元数据，并非预设冲突。npm 和 pnpm 缓存不能互换。

1. 允许访问镜像时，可将上例 `--registry` 改为组织批准的 npm 镜像。完全断网时，先在同平台、同架构、同 npm 主版本的受控准备机上校验 tgz 摘要，解到单独空目录。用**全新专用** `--cache` 运行一次下列 `npm ci`，准备阶段去掉 `--offline`，必要时指定 `--registry`。仅通过内部合规制品渠道准备本锁文件所需、按 integrity 验证的公开依赖内容，不复制个人缓存、`.npmrc`、令牌、会话或整套用户目录。
2. 目标机使用已预置的专用 npm 缓存。先验证本机摘要与发行的 `.sha256` 一致。使用普通继承权限、工作区以外的新目录；目录安装会创建链接，安装后**不要移动或删除** `package` 目录。`npm ci` 清理目标目录的 `node_modules`，只在新解压目录运行。

```powershell
$cache = Read-Host '预置专用 npm 缓存的绝对路径'
$stage = Join-Path $env:LOCALAPPDATA ('Ohmydsh-Offline-' + [guid]::NewGuid())
New-Item -ItemType Directory $stage | Out-Null
tar -xzf $pkg -C $stage
if ($LASTEXITCODE) { throw '解包失败' }
$bundle = Join-Path $stage 'package'
if (!(Test-Path (Join-Path $bundle 'package.json')) -or !(Test-Path (Join-Path $bundle 'npm-shrinkwrap.json'))) { throw '缺少项目根清单，禁止安装' }
if ((Get-Content (Join-Path $bundle 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).name -ne 'ohmydsh') { throw '不是目标包' }
Push-Location $bundle
try {
  $actual = npm --prefix $bundle prefix
  if ($LASTEXITCODE -or $actual -ne (Resolve-Path $bundle).Path) { throw '前缀不符，停止安装' }
  npm --prefix $bundle ci --cache $cache --offline --ignore-scripts --no-audit --no-fund
  if ($LASTEXITCODE) { throw '依赖未备齐，请在准备机补齐，勿关闭完整性检查' }
  npm --prefix $bundle ls --offline --depth=0
  if ($LASTEXITCODE) { throw '核对四个 OMP 直接依赖版本' }
} finally { Pop-Location }
& $dsh plugin --profile headless add $bundle --offline --ignore-scripts
if ($LASTEXITCODE) { throw '检查 profile、依赖目录和包管理器的离线条件' }
& $dsh headless --permission-mode read-only /omp-status
```

3. 最短验收：四个直接依赖均显示 19.8.2，且最后的输出包含 **Bun 版本和“沙箱、工作区和 OMP SDK 检查通过”**。不要只看状态命令退出码。无模型时提示缺少模型配置是预期行为。Web、sdk、sdk-preset 同理在各自 `plugin add` 使用 `$bundle --offline --ignore-scripts`；卸载 `remove` 不加 `--offline`。离线安装不代表已提供可离线推理的模型。

**准备机最短路径**：使用临时用户环境（独立 HOME、USERPROFILE、AppData、npm 用户/全局配置与缓存），不要复制个人配置。先执行上面解包和前缀检查，使用新的空缓存目录，准备机唯一需要可访问 npm 的步骤是 `npm --prefix $bundle ci --cache $cache --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org/`（可替换为批准的镜像）。用第二份全新解包目录、同一专用缓存重做离线步骤；确认直接依赖版本和 `node_modules\@oh-my-pi\pi-natives-win32-x64` 存在。不得在没有局部清单的临时目录运行无前缀安装。这里提供的是准备方法，不随包分发用户缓存。

**2. 配置模型**。下例使用 OMP 内置目录中实际存在的 DeepSeek 路由，需该供应商对应凭据。不会读取你原有 OMP 的密钥库。不要将密钥写进命令、模型 JSON、Git 或截图。

```powershell
$env:OHMYDSH_MODEL = 'deepseek/deepseek-v4-flash'
$env:OHMYDSH_API_KEY = [System.Net.NetworkCredential]::new('', (Read-Host '模型 API Key' -AsSecureString)).Password
& $dsh headless /omp-status
```

「配置已就绪」只表示本地配置齐备，不代表远端鉴权成功。若使用企业网关，按该网关规定安装其 DSH 必需插件并使用正确协议和模型描述，不要把网关密钥发给例子中的官方路由。

**3. 完成第一个任务**。切到要分析的可信项目根目录，再运行。默认按照当前 DSH 权限模式，这里显式只读。

```powershell
& $dsh headless --permission-mode read-only '读取 README.md，列出安装和测试命令，标注来源行号。'
```

交互终端显示会话 ID、工具名、状态和折叠字节数，不打印工具参数或结果全文。答案在 stdout，进度在 stderr。`--json` 保持 DSH 的逐行事件格式，可从 `session` 或 `final` 取 `sessionId`；重定向时用 `$env:OHMYDSH_PROGRESS='1'` 显式打开进度，`'0'` 静默。模型本身可能复述读到的内容；不要将敏感目录作为练习项目。

## 取消、继续、压缩和权限

- **取消**：前台按 Ctrl+C。headless 交互终端由插件临时接收按键，调用 DSH `agent.cancel`；宿主信号传至 `session.abort()`，3 秒仍未退出则终止工作进程。消息/步骤结束时写检查点，不会回滚写入。强杀或关闭整个终端可能丢失本轮。外部 SIGINT 或重定向下启动器仍可能先关闭句柄。
- **续接**：同工作区、`DSH_HOME`、profile、预设、路由/模型与凭据。先核实权限、审批和落盘结果，不重发中断命令。额外规则按会话取并集；新终端漏配不能弱化它。headless 不自动沿用已保存的全权限。0.1/0.2 缺少完整绑定，勿将旧 ID 直接交给新版本；使用冻结版和它原来的独立目录查看/导出旧历史。

```powershell
$id = Read-Host '上次 sessionId'
& $dsh headless --permission-mode read-only --session-id $id /omp-status
& $dsh headless --session-id $id /omp-audit
& $dsh headless --session-id $id '先核对上次已完成的步骤，再继续。'
& $dsh headless --session-id $id '/omp-compact 保留测试结果与未完成事项'
```

`/omp-compact` 使用 OMP 摘要，可能调用模型；短会话不一定能压缩。`/omp-help`、`/omp-status` 不调用模型。DSH 记录和 `$DSH_HOME/storages/ohmydsh` 可能含敏感数据，备份应包括两者。快照保留 OMP JSONL、当前分支、已保存的子任务记录（`history://`）、与子记录配对的 `agent://` 最终输出及 `local://` 普通文件。后两类各最多 16 MiB、256 个，不跟随链接；只读模式不恢复磁盘文件，保留原快照。0.3.0 当时未保存的子任务输出无法追补。

**重启不是继续执行旧程序。** 同一 SDK 客户端内核可跨轮复用；退出、切换配置或 headless 新进程后，`/omp-status` 区分驻留与冷启动。快照记录了 eval 或意外中断时，冷启动会向用户和下一次模型请求提示 `ODSH_RECOVERY`。内存变量、句柄、在途流和运行中的作业不复活；先看 `/omp-audit`、`/omp-jobs`、`/omp-todo` 和工作区结果，再决定是否继续。不要重新执行有副作用的旧单元格来重建变量。

**分支与停放状态**：`/omp-branch ID` 只移动当前 OMP 消息游标。兄弟分支仍能按名读取同会话的 `agent://`、`history://` 和 `local://`；读旧记录不会自动启动子任务。再派同名任务通常分配 `名字-2`。只读时 `ODSH_UNLOADED` 表示有已发布文件但未装载，不代表仍在运行。`idle` 是活体空闲，`parked` 是仅有记录；等待本身不会使它继续。显式 `write agent://名字` 才可尝试用原配置恢复，仍过当前 `write` 与 `task` 两条宿主策略；旧版没有匹配的恢复约束、配置改变或上游隔离任务均可能只读不可唤醒。先看结果和审计，避免重复发送。

原版 OMP `fork()` 与 DSH「在新对话中分支」不是同一操作。普通 DSH 派生 ID 有继承的宿主记录，但未必有可核实的来源 ID，插件不猜测或导入父会话快照、成果和一次性审批。安全隔离请使用独立 DSH_HOME、独立工作区及**新会话**，不选分支或续接。

- **权限**：受限模式下整个 Bun 引擎由 DSH 沙箱启动，启动失败不降级。0.2 不再注册 `ohmydsh_execute`。策略请按实际工具名配置：直接调用、挂载命令和 JS `tool.*` 分别进 DSH 管线，`bash` 在 Windows 另过 `pwsh`；任一必经检查拒绝即停止该调用。执行前的宿主守卫不能被允许审批覆盖。DSH 看到 OMP 的参数结构（单路径附 `file_path`），不意味着执行了 DSH 内置工具的私有逻辑。普通脚本内部的系统调用、受信任扩展不经逐语句审批。需要逐调用审批时，设置 `$env:OHMYDSH_APPROVAL='["*"]'`；部分工具可指定 `'["write","edit","bash"]'`。`ask` 仅对要求审批的调用发起请求。headless 通常没有交互答复方，缺少答复或 `--approval-policy never` 时拒绝。审批说明可能含参数，保护 DSH 会话日志。
- **拒绝状态**：拒绝或宿主阻止结果，即使模型接着回答，仍返回非零，`--json` 的 `final.reason.kind=error`，消息含 `OHMYDSH_DENIED`。这不等于没有任何副作用：执行后拦截无法撤回文件写入。`/omp-audit` 只显示最近 30 条工具名、调用 ID、阶段和时间；原生 `approval/asked`、`approval/decided` 由 DSH 写入。普通工具错误可由模型处理，不保证所有请求的操作成功。
- **隔离**：Windows ACL 只是部分文件写隔离，不是网络、读取或任意代码的完整隔离。只操作可信目录和扩展；不要将 `DSH_HOME` 放进可写工作区。**同一 DSH_HOME 的不同 profile 共享宿主历史，不是安全边界。** 跨身份、供应商或敏感项目请分开 DSH_HOME、工作区、用户和会话 ID。

## 原生预设和安全切换

同一 `sdk-preset` 可并列安装标准预设、Ohmydsh 与可信本地 `dsh-full-freehand`。下面 `$free` 是操作者另行取得并核验的归档路径，不由本包提供。只使用 Ohmydsh 时省略 FreeHand 安装行。

```powershell
& $dsh plugin --profile sdk-preset add $pkg --ignore-scripts
& $dsh plugin --profile sdk-preset add $free --ignore-scripts
& $dsh sdk-preset --dump-config | Select-String 'preset-standard|preset-ohmydsh|preset-dsh-full-freehand'
```

**Web 快速入口**（按 0.3.0 独立验收的真实 Web 菜单，非 Desktop GUI）：还要在同一隔离环境执行 `& $dsh plugin --profile web add $pkg --ignore-scripts`，启动 `& $dsh web --host 127.0.0.1 --port 0 --no-open`，打开返回的本机地址。若有自定义路由补丁，`--patch $localRoutes` 放在 `web` 之后、`--host` 之前。

1. 点「新会话」，在输入框上方的「标准模式」菜单选 **Ohmydsh**（预设）。
2. 点输入框右下的模型按钮（可能显示「请选择模型」或上次模型），在 **Oh My Pi** 分组选择已配置模型。示例显示为 **Loop**，它来自模型的 `name`，不是固定菜单名称。`ohmydsh/omp` 是 SDK 路由 ID，不一定是可见文字。
3. 输入 `/omp-status` 核对模型、工作区和权限。新会话可能恢复标准模式却沿用上次模型，每次都要分别检查。标准或 FreeHand 请选各自的模型，不能只切换预设。

`sdk-preset` 的 `initialize` 选模型，不接受直接选预设参数。用一次性的启动补丁设置新会话的默认预设：将以下内容写入独立配置区 `omp-preset.yml`，让客户端启动 `& $dsh sdk-preset --patch <该文件绝对路径>`，初始化消息见下。移除本次 `--patch` 即恢复原默认；变更默认不转换旧会话。

```yaml
- id: agent-preset-registry
  config:
    default: ohmydsh
```

`ODSH_PRESET`、`ODSH_PROFILE_BINDING` 或 `ODSH_WORKSPACE_BINDING`：不要删除绑定或复制状态，回到原 profile、预设、工作区与模型，先检查 `/omp-status` 和 `/omp-audit`，切换用途则新建 ID。`MODEL_SWITCH_COMPACTION_FAILED`：DSH 尚未完成切换，检查目标 `contextWindow`、输出保留量及原路线可用性。使用原模型恢复；Ohmydsh 会话可执行 `/omp-compact`，核查摘要再继续。不要盲目重放原任务。只有 `session/resume` 返回 `{}` 不证明后续步骤成功，检查 `turn/end`。

**插件未加载时无法替宿主阻止显式跨 profile 续接。** 实测在只装 FreeHand 0.1.6 的目标 profile 显式传入同 HOME 下的旧 `sdk` ID，旧用户文字和助手回答会被发给另一路由。跨信任域最短安全切换：退出客户端，换独立 DSH_HOME 和工作区，初始化新 ID，不传旧 ID。要卸载只执行 `& $dsh plugin --profile sdk-preset remove ohmydsh`，不要删除另一个插件或共用的历史。

## 驻留会话与原生交互

同一安装包另装到隔离的 SDK profile：

```powershell
& $dsh plugin --profile sdk add $pkg --registry=https://registry.npmjs.org/ --ignore-scripts
$env:OHMYDSH_INTERACTIVE = '1' # 仅用于有问答界面的客户端
```

**没有 SDK 客户端？** 包内附带可选的终端示例（Node ≥22），只负责转发真实 DSH SDK 消息。先将当前目录切到可信工作区。`/exit` 正常关闭，重开时末尾附会话 ID 将按只读续接。只有看到明确的审批说明且确认范围后才输入 `yes`；其他回答拒绝。不要把模型输出当成审批说明。

```powershell
$env:DSH_CLI = $dsh
$env:OHMYDSH_APPROVAL = '["write","edit","bash","eval"]'
$client = Join-Path $env:DSH_HOME 'profiles\sdk\node_modules\ohmydsh\src\console.mjs'
node $client
```

实测 ConPTY 的脱敏摘录（合成数据；两个写入由同一 DSH Session 请求，第一次拒绝，第二次明确批准）：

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

**已有客户端**：启动 `& $dsh sdk`，不是在 shell 中逐行输入普通问题。它用逐行 JSON-RPC；下面是脱敏的最小消息示例，每次等收到上条请求的响应后再发下一条：

```jsonl
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"cwd":"<可信工作区绝对路径>","provider":"ohmydsh","model":"omp","approvalRequests":true,"capabilities":{"userQuestions":true}}}
{"jsonrpc":"2.0","id":2,"method":"session/prompt","params":{"sessionId":"session-local","contentBlocks":[{"type":"text","text":"/omp-tools"}]}}
{"jsonrpc":"2.0","id":3,"method":"session/wait","params":{"sessionId":"session-local"}}
{"jsonrpc":"2.0","id":4,"method":"shutdown","params":{}}
```

把 `cwd` 改为可信工作区。使用新 ID；续接旧 ID 时先发 `session/resume`，参数 `sessionId`、`permissionMode: "read-only"`。重复 `session/prompt` 和 `session/wait`，同一 Agent 保留 OMP Session、工作进程和 JS 内核。客户端从 `session.event` 读取答案、结束原因和审批事件；逐项展示 `approval/request`，回传 `outcome`（`allowed-once` 或 `rejected`）；遇到 `user-question/ask` 回传 `answers`。`test/sdk.mjs` 的自动回答只用于测试。显式 `shutdown` 和关闭输入管道都会回收该客户端拥有的引擎；关闭前应等待 `session/wait`，否则视为取消。`headless` 不保持后台进程。

在两种 profile 中使用 `/omp-tools`、`/omp-skills`、`/omp-context`、`/omp-stats`、`/omp-todo`、`/omp-jobs` 查看状态；`/omp-name 新名`、`/omp-thinking high`、`/omp-reload` 调用上游会话操作。`/omp-tree` 查看节点，`/omp-branch ID` 切换 **OMP 对话** 节点，不回滚工作区或 DSH 历史。`/omp-copy` 返回上条回复，`/omp-export` 返回包含系统提示的完整文本，可由操作者自行重定向；勿公开原始输出。SDK 操作需要有效配置；受信扩展可执行自己的代码。

## 设置与排错

|设置|用法|
|---|---|
|`OHMYDSH_MODEL`|`provider/id` 或 OMP 自定义模型 JSON。自定义路由提供 `provider`、`id`、`name`、`api`、`baseUrl`、`input`、`reasoning`、`contextWindow`、`maxTokens`、`cost` 和必要的 `compat`，以服务商真实参数为准。只填模型名不会猜协议、价格或上下文上限。|
|`OHMYDSH_ROUTES` / `OHMYDSH_ROUTE`|多路由：`{"work":{"model":"deepseek/deepseek-v4-flash","keyEnv":"OHMYDSH_KEY_WORK"},"lab":{"model":"deepseek/deepseek-v4-flash","keyEnv":"OHMYDSH_KEY_LAB"}}`。凭据分别从两个变量读取，`OHMYDSH_ROUTE=work` 选择默认路由；SDK 可直接指定 `model: "lab"`。`/omp-models` 列表不含密钥。路由名、模型描述或密钥变化即分开 OMP 快照；切回原值恢复原上下文。DSH 自身会话、审批和工作区仍共享，强隔离应分开 DSH_HOME、工作区和用户账号。|
|`OHMYDSH_THINKING`|按目标模型支持的值指定，例如 `high`；不设置时由 OMP 决定。|
|`OHMYDSH_SETTINGS`|OMP 设置的 JSON 对象，如 `'{"edit.mode":"hashline","compaction.enabled":true}'`。空缺字段用上游默认值；为了宿主门控和会话隔离，禁用推测启动、跨实例任务、子代理工作线程和共享 MCP/LSP daemon。|
|`OHMYDSH_SDK`|SDK 可选项 JSON，如 `'{"toolNames":["read","grep"],"restrictToolNames":true}'`。还可传 `appendSystemPrompt`、`systemPrompt`、`systemPromptTemplate`、`customSystemPrompt`、`spawns`、`noContextFiles`、`waitShellJobs` 等。不手工重建提示。|
|可选审阅与目标|`OHMYDSH_SDK='{"planReview":true,"toolNames":["read","write"]}'` 启用上游 `propose`，审阅 `local://review-plan.md`；提交审阅不代表同意执行。`'{"guidedGoal":true,"toolNames":["read"]}'` 启用 `goal` 创建、查看和完成。两种模式互斥，不扩大 `restrictToolNames` 的限制；建议新会话使用。|
|`OHMYDSH_TRUSTED`|默认关闭项目扩展、MCP 与 LSP；只在审查过安装包及项目配置后设为字符串 `true`。受信扩展作为代码执行，可能访问模型配置。`OHMYDSH_SDK` 可传 `additionalExtensionPaths`、`enableMCP`、`enableLsp`。工作区技能与 AGENTS.md 由 OMP SDK 解析。|
|`OHMYDSH_BUN` / `OHMYDSH_STATE`|自动查找 PATH 中 Bun 原生可执行文件；查找失败时指定 `bun.exe` 绝对路径而非 `.cmd`。可将 SDK 状态改到另一个专用绝对路径，原会话不会自动迁移。|

`OHMYDSH_MODEL 应为 JSON 对象`：检查引号或改用 `provider/id`。`Unknown OMP model`：核对大小写和模型是否在本版本 OMP 目录。401/403：确认目标地址、授权、网关插件要求；不要贴出请求头。`session ... does not exist`：核对 DSH_HOME 和 ID。找不到已安装的插件：用 `& $dsh plugin --profile headless why ohmydsh` 检查当前终端实际选择的 profile。

`ODSH_WORKSPACE` 指沙箱中不能进入工作区；`ODSH_PROFILE` 指引擎未正常启动或退出（可能是包所在 DSH_HOME 不可见）。Windows 下 Python 3.13+ `mkdir(0700)` 等私有父目录可能使 Bun 不可见。请在普通继承权限的独立目录新建 profile 并重新安装，在可访问的可信工作区运行 `& $dsh headless --permission-mode read-only /omp-status`；不要修改现有 ACL 或提升权限。状态页不调用模型，也不验证供应商鉴权。

## 停用、卸载与回滚

本 profile 每次启动自动挂载。临时停用：关闭专用终端，在原来的终端使用原 profile。重新启用：重设专用 DSH_HOME 和模型配置。彻底卸载前确认使用的是上述独立目录：

```powershell
& $dsh plugin --profile headless remove ohmydsh
& $dsh plugin --profile sdk remove ohmydsh # 仅在装过 sdk 时
Remove-Item Env:OHMYDSH_API_KEY -ErrorAction SilentlyContinue
```

安装上一版：仍在该独立目录执行 `plugin --profile headless add` 并指定之前保留的可信 tarball。卸载只移除依赖和 bundle，不替你清除会话；若需清理，请先确认备份再单独处理专用目录。原用户安装和其他 profile 不需要改动。

## 本机复验与结果

从源码目录运行，需本地 OMP 依赖、Node 22+、Bun、npm、DSH；Windows 进程树验收另需 PATH 中的 64 位 Python 3.13+ 和 `tar`。依赖预备完成后，测试离线解包并链接本地 `node_modules` 供 DSH `plugin add --offline` 使用，合成模型只在 127.0.0.1，测试结束后卸载并清理。指定经核验的 `$env:OHMYDSH_FREEHAND_TGZ` 才额外运行原包双向共存对照。

```powershell
if (!$env:DSH_CLI) { $env:DSH_CLI = Read-Host '可信 dsh.cmd 的绝对路径' }
$env:OHMYDSH_BUN = (Get-Command bun.exe -ErrorAction Stop).Source
if (!(Test-Path .\package.json) -or !(Test-Path .\npm-shrinkwrap.json)) { throw '请从 Ohmydsh 源码目录运行' }
$prefix = (Resolve-Path .).Path
if ((npm --prefix $prefix prefix) -ne $prefix) { throw 'npm 根目录不匹配' }
npm --prefix $prefix test
npm --prefix $prefix run build
npm --prefix $prefix run test:tools    # 22 项专项和停放、分支控制
npm --prefix $prefix run test:journey  # 长任务、重启和回环适配器
npm --prefix $prefix run test:host     # 含以上两个专项
Get-FileHash .\dist\ohmydsh-0.5.0.tgz -Algorithm SHA256
```

构建检查依赖完整性、JS 语法及包内容白名单并输出安装包哈希。测试基准直接使用未改写 `createAgentSession`，与插件按相同安全约束进行模型请求字段对照，不是原 TUI 的逐像素复刻。已验证：干净安装和卸载；无密钥状态、帮助、错误修复提示；多轮、工具绑定和有序回填、图片、技能、真实文件编辑、审批与沙箱拒绝、推理分流、503 恢复、截断、主动/阈值压缩及续接、子代理隔离与回传、可信扩展与 MCP、流式取消。**没有实测真实模型质量、Benchmark、Desktop GUI 或全部工具的所有分支**。详见 [功能矩阵](MATRIX.md)、[来源与许可](UPSTREAM.md)。

0.5.0 未将协议替身或拒绝计作真实外部成功。此机受限 Bun 启动需要管道的调试器和语言服务器出现 `EPERM`；未获授权不得通过改 ACL、全权限或非受管外部进程规避。GitHub/GitLab 只验证到命令流替身；未验真实账户、扫描后端或视频解码。详见矩阵的分级表。
