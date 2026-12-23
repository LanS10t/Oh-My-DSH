# Oh-My-DSH 0.7.0 功能矩阵

## 0.7.0 会话记录与压缩诊断

- `/omp-sync` 默认关闭。当前会话显式确认后，只同步新完成的、经宿主批准的顶层 Todo 状态和 `read` 返图；不记录任务标题、文件路径或无关正文，不增加工具声明或重跑工具。关闭不删除旧记录。换模型、续接或导出时按可能包含这些内容处理。
- DSH 0.3.0-rc.4 聊天工具详情显示状态或附件 JSON，轨迹的结果页可查看图片。同一宿主步骤包含多个 OMP 调用时，轨迹可能把工具集中在第一轮；以聊天轮次为准。
- `/omp-context`、`/omp-status` 显示最近一次自动压缩结果，区分已提交、固定开销或空间不足保护、无收益等跳过、失败和取消。沿用 OMP 19.8.2 原生判据，不以越阈值代替提交，不以小窗口测试代表模型硬上限。

上游统一指 [OMP 19.8.2 的固定提交](https://github.com/can1357/oh-my-pi/tree/e3b95344b3f24c7bbe42c9e482b05419cd337a00/packages)：`C` = `coding-agent/src/`，`A` = `agent/src/`，`P` = `ai/src/`。`D` 指 DSH 0.3.0-rc.4（历史验收为 rc.3）的 `@deepseek-ai/dsh-` 各模块。`src/` 为本插件。详细版本和运行时来源见 [UPSTREAM.md](UPSTREAM.md)。

- **对照**：`test/reference.mjs` 直接加载未改写的 OMP SDK；`test/host.mjs` 将本次 tarball 解包、关联已安装的固定依赖，用独立 DSH_HOME 离线 `plugin add`，调用真实 DSH。两侧同模型描述、同工作区、同隔离选项、同合成 SSE。用 SHA-256 比较逐条消息、全量工具定义和其他字段，不输出请求正文。不是完整联网安装或原版 TUI 的对照。
- **宿主**：`npm run test:host` 经 DSH 原生服务执行并检查效果。**契约**：`npm test` 验证生命周期边界，非宿主端到端。**复用**：由运行时实际选择或执行，但未单独做成功用例，不能计作验证通过。**缺口**：无对应宿主实现或未复现同等行为。

## 0.6.0 宿主模型与原生设置

- **选择**：安装不会更改宿主默认模型。Web 和 `sdk-preset` 按实际挂载的预设启用。无预设的 `headless` 专供本插件，保留旧显式环境路由；普通 `sdk` 不自动接管已有模型。隔离验收使用 Desktop 随附 CLI 的 Web，不操作常用桌面。升级前的独立路由续接仍需原配置；换到宿主模型请新建会话。
- **工具与提示**：OMP 的 `createAgentSession` 决定实际工具、挂载、提示、子任务及工具返回。宿主外层不声明另一套工具，也不转发标题请求。`tools.commands` 默认 `true`；关掉后以原生独立 schema 发送。问答服务、平台依赖、模型能力及扩展信任会改变工具集合；不按固定数量判定一致。`read`、嵌套及同名命令仍经过宿主审批。DSH 界面自己的上下文、用量与命令记录不是 OMP 请求正文。
- **声明差异**：无扩展的文本模型，SDK 非交互主请求为 `read bash edit eval glob grep task wait todo web_search write`；Web 有问答服务时多 `ask`。两者将 `ast_edit debug lsp` 挂载，`resolve reject report_issue` 为特殊命令，非丢失的 DSH 工具。关掉挂载且启用问答时原生 SDK 独立声明 18 项。`propose`、`goal` 和实验工具等的注册不等于当前轮可用。
- **语言服务**：保留默认 `lsp` 工具和原生 schema；`/omp-set lsp.enabled false` 可关闭。`OHMYDSH_TEST_GROUP=editors` 的 `test/host.mjs --tools` 分开测独立原版协议 hover、插件状态、审批拒绝、服务不可用、写入及显式关闭。Windows rc.4 的 `windows-acl` 自报 `partial`，允许状态查询，拒绝启动外部服务。独立原版 hover 不能证明插件能启动；仅宿主明确报告 `full`、固定 SHA-256 可信独立服务和逐次批准时才允许指定文件调用，未实机验证 `full`。不采用项目配置、插件、本地搜索、共享代理、写后或全库自动执行。
- **模型**：引用 DSH 原 provider/model 和适配器，宿主负责协议、鉴权和模型能力。`/omp-import` 固定当前引用，`/omp-follow` 清除主模型、推理、温度和输出上限覆盖。`role.task`、`role.smol`、`role.slow`、`role.plan`、`role.tiny` 仅授权相应原生角色，不强制每轮调用；由 `/omp-reset role.task` 等单独恢复。模型路由分开恢复 OMP 快照；同一路由换账号无法自动识别。切换期间若 DSH 自己先拒绝压缩，回原模型核实历史与已执行操作，另开会话，不重放请求。
- **高级设置**：`/omp-settings 模型|工具|压缩|循环|子任务|提示`（任选一个分组）。原生定义来自 `C config/registry.ts`、`C session/settings.ts`、`C tools/settings.ts`、`C task/settings.ts`。覆盖存于本插件当前 profile；按键重置恢复继承，不等于删除历史。原生参数包括编辑匹配、读文件截断、检索与工具开关、循环保护、重试预算、异步作业、任务并发与深度、提示风格和工作区树。DSH 外层消息队列、适配器重试及协议不由内层设置替换；不开放任意 endpoint、凭据、权限、跨实例、TUI 外观、自动换商或原生登录。受限环境不启用共享服务、推测性子任务或工作线程。
- **压缩**：`C session/compaction/registry.ts` 的模式解析与自动选择，`soft`、`snapcompact`、`handoff`、`spotlight`、`shake`、`smolscan` 仍有各自前提。显式 `remote` 不适用于 DSH 授权桥。固定 token 与百分比阈值、保留量、摘要上限、异步策略及中途压缩在「压缩」分组。`/omp-context` 查看 OMP 自身计量，宿主 `/compact` 不是替代品。
- **对照入口**：`node test/host.mjs --models` 检查工具名称、描述、schema、系统提示、回送、模型和压缩。`OHMYDSH_FREEHAND_TGZ` 指向已校验的 0.2.0 包（SHA-256 `06a0293b22d95c95257403ecec982107986f98eff169bfbb081ca7710ba8fa98`）时，`node test/host.mjs --coexist` 加测双向安装、历史、拒绝及移除。FreeHand 保留微软循环，采用关闭工具挂载和启用 LSP 的 OMP 集合，不能用本插件默认集合替代对照。

以下为历史版本当时的分级证据，不表示 0.6.0 已重新执行所有场景。

## 0.5.0 新增 22 项对照：Windows x64，DSH 0.3.0-rc.4

`npm run test:tools` 离线解开本版包，启动真实 DSH，与无插件改写的 OMP 19.8.2 SDK 使用同一回环模型和隔离工作区。逐项核对工具声明（含参数）、调用后反馈和可观察状态；另以宿主审批拒绝同类请求，检查 `turn/end`、模型得到的拒绝或无下游调用。测试依赖仅在隔离夹具中挂载，不进入安装包。`OHMYDSH_TEST_GROUP` 可选 `scope`、`local`、`memory`、`services`、`modes`、`editors`、`modalities` 定向复跑；完整验收时不要设置它。

**分级**：新增 A 14 项（实际 SDK 工具行为，含本机存储或回环模型），B 2 项（真实 HTTP 到回环服务），C 2 项（替换外部 CLI 流，非实际外部程序通过），N 2 项（仅负向边界），X 2 项（原版可用、宿主受阻）。原有 16 个内置工具的行为用例另计。38 项并不等于 38 项全功能通过。表内结果只针对所列操作和固定输入，未访问真实云服务或真实账户。

|工具|级别|实际行为、错误或副作用|
|---|---|---|
|ast_edit|A|同一 JS 文件的 AST 匹配产生提议，未执行确认前不算落盘；真实分支分别应用和丢弃。|
|resolve|A|应用一次，把 `sum(2, 3)` 改为 `add(2, 3)`；第二次无待处理；拒绝组不改文件。|
|reject|A|丢弃后核对原文件未改；再拒绝不产生新动作。|
|propose|A|显式启用审阅，缺文件失败；实际写 `local://review-plan.md` 后上游校验通过并提交审阅，不代替人的执行许可。|
|report_issue|B|测试专用同意状态和本地收集器；不凭即时应答判定，核对本地 HTTP 收到合成报告；拒绝组零提交。|
|debug|X|原版在本地 DAP 服务完成 launch、threads、terminate；宿主实际调用在 uv_spawn 报 EPERM，适配器无流量。|
|lsp|X|原版对本地测试语言取到第 1 行 hover；宿主同样 EPERM。上游 `details.success=false` 现在计为失败，拒绝进入宿主错误状态。|
|find|A|实际搜索合成文件并用回环 judge 选中目标行；空查询失败。比对命中内容，不要求耗时相同。|
|security_scan|N|仅查询不存在的本地操作，模型得到 `Unknown security operation`；没有启动扫描或验证真实扫描后端。|
|github|C|实际 `file_read` 组装 gh 请求并解码本地替身的 base64；非法绝对路径被拒，拒绝组零命令。|
|gitlab|C|同上，独立 glab 命令和协议结果。两个 CLI 测试用受信扩展替换 Bun.spawn 的指定命令流，PATH 只放隔离的无操作命令和运行依赖；未验证 Git 登录或真实联网。|
|web_search|B|合成宿主凭据使 web_search 对本 Agent 可见；实际 SearXNG 请求至本地端点并回填指定正文；无宿主能力时受 `tools.get(name,agent)` 掩码限制，拒绝组无查询。|
|memory_edit|A|以 recall 返回的真实 ID 更新，再召回核实新值，缺失 ID 失败。|
|retain|A|真实本地 mnemopi，关闭嵌入和 LLM，保存合成事实；不加载个人资料。|
|recall|A|修改前后分别核对事实原值、新值和原值消失。|
|reflect|A|本地无 LLM 路径基于召回事实形成回复，非外部模型质量验收。|
|learn|A|仅临时本地记忆库，完成 lesson 写入；未证明跨引擎长期保存。|
|manage_skill|A|在专用进程内创建、重名报错、删除受管技能；不会更新个人技能库。|
|think|A|Anthropic 回环 SSE 实际声明 `_think`，合成参数，执行回填固定占位内容；显式审批拒绝亦反馈到模型。|
|yield|A|终止型提交不要求同轮再请求；下一用户轮验证结构化参数和 `Result submitted.` 已进入上下文。|
|goal|A|显式目标模式，缺目标失败，创建、读取和完成的状态均回填。|
|video_read|N|Responses 兼容标记开启但无原生视频输入，工具没有声明；刻意返回未绑定 ID 的调用，两侧只回 `Unknown video_id`，拒绝时是审批失败。没有解码成功。|

**平台边界**：`test/editor-service.mjs` 仅实现所需 DAP/LSP 协议，不执行被调试程序。独立受限诊断中同一个 Bun 子命令在 stdio 全部忽略时可运行，需要输出管道时返回 EPERM，切换 Node 可执行文件同样失败。未改 DSH 沙箱、权限模式或系统 ACL。不能据此断言所有 Windows 环境或全部语言服务都失败。`C sdk.ts` 的 restricted roster 不启动记忆后端，mnemopi 用未启用 `restrictToolNames` 的明确本地设置。`P providers/openai-responses.ts:2209` 需真实视频输入，DSH 当前插件只接收文字和图像。

### 真实状态、分支与派生

- `test/scope.mjs` 比对原版活体 `idle` 与冷恢复 `parked`。0.4.0 恢复后发消息报 `no reviver registered`，`wait` 无任务；不是显示文字不同。0.5 按 `C main.ts:2542–2564` 挂载上游恢复工厂，限定本 worker 的存储、工作区、配置及原始信任级别；只有新获准消息触发唤醒。`write agent://...` 另过 `task` 身份。拒绝 → 允许一次 → 再拒绝，只有允许时子代理收到新输入并能继续回传；无自动重放。0.4 没有子任务策略印记的记录只供查看。
- `C internal-urls/agent-protocol.ts:765–817` 按会话目录和 ID 找发布物；`C task/output-manager.ts:98–144` 根据既有 `.jsonl` / `.md` 分配不冲突的后缀。原版和插件回到发布前叶、建立兄弟分支，首次请求无旧值，按名读取后模型看到会话内结果；再次同名创建得到 `Verifier-2`，独立新 ID 无记录。压缩后读取另见长任务。只读模式遇到已知落盘结果提示 `ODSH_UNLOADED`，不把未装载误报为还在计算。
- 独立上游证据表明 OMP 原生 `fork()` 新 ID 也可按名取回，未证原生 fork 重启。DSH SDK stdio 没有 `session/fork` 方法，本版以临时观察插件调用 Web 使用的 `sessionQuery.observeSession(...).data.fork()`，不是 UI 点击。`D session/src/types.ts:114–123` 表明普通派生仅有 `isSeeded`、不保证 `parentSession`；实测首次和再次启动均不能按名取回父 OMP 结果，未猜测关联或复制一次性许可。DSH 自身继承的消息不是独立隔离边界。

## 0.4.0 长任务最终验收

从仓库根目录运行 `npm run build` 和 `npm run test:journey`。`test/journey.mjs` 驱动同一回环模型：一份未改写 OMP 19.8.2 SDK 连续会话；真实 DSH SDK 两轮后 EOF，第二个客户端 `session/resume`；另用三个 headless 进程接同一 ID。模型回复由受控脚本决定，动态证据来自实际文件、工具反馈、父子会话、供应商请求和交付物，不代表真实模型质量或计费环境。下文旧版本对照为历史结果，本仓库不提供旧包。

|验收项|真实观测与差异|结论|
|---|---|---|
|任务开始、工具和重试|todo → read → 合成 503 → 相同请求重试 → `local://` 写入。相同用户输入、模型、工作区；比较所有字段、消息角色和工具定义，检查临时错误没有吞掉 read 结果。|通过|
|在途子任务和显式等待|`task` 分派 Verifier；回环服务卡住子代理，直至父代理实际请求 `wait`，子代理再发 `read`。子代理未见父任务私有值；父任务收到子代理真实读取的另一随机值。随后故意读不存在文件，模型看到错误且能结束 todo。|通过|
|两次自动压缩|发起 `task` 和父轮收尾的 usage 各报 51000，均超过 25000；未调用 `/omp-compact`。使用原生 soft、关闭异步预取，观察到 4 条摘要请求，分别核对输入；摘要只回传摘要模型实际看到的标记。|该设置通过；未覆盖远程、异步及全部压缩策略|
|继续、重启、最终交付|下轮能用摘要和真实 `local://` 收据，实际写入报告。冷启动后重新读取文件并验证两个随机值，读 `history://Verifier` 记录及 `agent://Verifier` 最终文本。0.3.0 只有记录，后者错误地显示尚无结果；0.4.0 复原已发布的结果。|修复并通过|
|原版请求差分|各 22 请求，原版连续会话与重启后两个请求含 `idle` / `parked` 差异。0.5 回归只归一化耗时、历史时钟；上述两条单列，校验角色、工具和各自真实状态，**不计等价**。|其余 20 条按时间归一化比较；没有逐字节 22/22 等价声明。|
|主动换窗|只给 `context_notes`、`new_context`、`read`、`grep`，启用实验能力、关闭普通自动压缩。模型保存笔记、调用 `new_context`，新进程续问仍含 notebook；原版与 headless 的 4 条完整请求一致。|通过|
|中断而非正常结束|`test/resume.mjs` 在实际写入后、子模型流未结束时断开 SDK；外部更新文件，重启后仅一条请求，已完成回执仍在，用户和模型收到 `ODSH_RECOVERY`，未重放任务或覆盖新内容。|已提交记录可续，未完成子进程不复活|
|内核与不可复原状态|同一 SDK 中 JS 值 17→19。重启后 `typeof` 为 undefined；headless 新进程同样。仅冷恢复时加入一次上游 custom message，告知恢复边界，上一轮嵌套写入未重做。|明确差异，非自动执行旧代码|
|外部适配器|`test/adapters.mjs` 仅连 127.0.0.1。Anthropic Messages SSE 实际 tool_use → tool_result → 续问，三条请求对比，仅归一化独立会话、prompt UUID 和衍生校验值，验证同一会话 ID 稳定。MCP HTTP 实测拒绝时 `tools/call` 为 0，允许时仅 1 次且模型看到真实返回值。|本地协议通过；未连接真实服务、OAuth 或远端账户|

原有 16 项行为回归：`read`、`write`、`edit`、`bash`（含挂载命令）、`glob`、`grep`、`ast_grep`、`task`、`wait`、`todo`、`ask`、`eval`、`checkpoint`、`rewind`、`context_notes`、`new_context`。新增 22 项分级见上表。

**依据与边界**：`C task/executor.ts:3661–3690` 发布 `<id>.md` 和可选 JSON，`C internal-urls/agent-protocol.ts:765–817` 读取该目录，单存 transcript 不够。仅在受限 worker 中保存与子记录匹配的普通文件，不恢复链接或执行文件；结构化 JSON 保存路径受同一白名单限制，单独的结构化子任务未全流程验证。`C eval/js/context-manager.ts:179–254` 的活动内核和丢失标志是进程内资源；`D headless/src/index.ts` 一次任务后退出。跨进程不序列化运行中的解释器、句柄或网络请求，冷启动与原版连续运行不相同。只读模式跳过磁盘文件恢复，不申请扩权。

## 会话主链

|能力|上游或宿主依据|本地实现|证据与差异|
|---|---|---|---|
|安装、启停、回滚|D base、headless、sdk-app、sdk-preset 与 agent-preset-registry|`profiles/headless.yml` 提供 `preset-ohmydsh`，实际装载预设和模型路由分别核对|历次 headless、sdk、sdk-preset 实测。独立 0.3.0 Web 验收确认“标准模式”预设菜单、Oh My Pi 模型分组和错配拒绝，本轮据此改写指南与提示；未将旧版 Web 或 Desktop GUI 计为本版重测。|
|终端帮助、状态、折叠与错误|D headless/src/startup.ts:53–74、json-stream.ts；D commands/src/index.ts:285|`terminal.mjs`、`plugin.mjs`；帮助和审计、stderr 进度、受限 worker 体检|实机 `/help`、`/omp-help`、`/omp-statu` 不发模型请求。静态 `--help` 没有插件命令扩展口。|
|身份、生命周期、取消|D cmdline/src/index.ts:123、sdk-app/src/index.ts:55、subprocess/src/types.ts:169–195；C session/agent-session.ts `abort`|`captureCancel`、`channel.mjs`、`worker.mjs`；按 Agent 绑定，SDK stdin end/close 及 dispose 回收；受限启动仍先 `sandbox.confine`，再交 `subprocess.spawn`，关管道、超时 terminate、waitForExit|流式、长工具取消、空闲与在途 EOF、终止客户端、独立 Job 观察，详见下表。仅对宿主管理范围负责，不能承诺任意脱离进程组的孙进程。|
|系统与开发者提示、工作目录、日期、指令、工具说明|C sdk.ts `createAgentSession`、`buildSystemPrompt`、session/date-cwd-reminder.ts、prompts/|`runtime.mjs` 传 cwd、模型和经路径筛选的 SDK contextFiles、skills；`plugin.mjs` 省略 DSH 重复的 runtime-context/skill-catalog/agent-instructions|对照默认及 appendSystemPrompt；保留 OMP 角色与供应商投影，不拼近似系统提示。不合并其他 DSH 插件的私有 system 段；不读取个人 OMP 会话。|
|设置和模型注册|C config/settings.ts、model-registry.ts；P auth-storage.ts|`settingsFor`、`prepareCall`、`journal.mjs`，路由/模型/密钥分开内核和快照；内存 AuthStorage，具名路由按需只传入一把密钥|合成双模型、多密钥、换回原身份检查真实请求，SDK 指定 beta 走另一路由。宿主历史与工作区不隔离，非 OAuth、多账户登录或跨账号自动故障转移；未测真实付费服务。|
|推理内容、努力级别、图像与协议|A thinking.ts、A agent.ts、P providers/；D llm/src/types.ts、attachment/src/index.ts|透传原生 model 配置和 thinkingLevel；`runtime.mjs` 分流思考与文本；`inputFor` 经 DSH 取图|宿主合成 DeepSeek high、Responses xhigh、Anthropic Messages SSE 回环；图像输入契约、真实 PNG 工具读取。不将文件、卸载图或音频伪装成文本，真实视频未测。|
|工具选择、说明、参数校验、并发和回填|C tools/registry.ts:640–930、tools/tool-commands.ts；A agent-loop.ts:3402–4048、wire-tools.ts|`runtime.mjs` 使用 SDK 自身工具规划；`worker.mjs` 只在真实执行点暂停，保留排序、privateArgs、回调和标准错误转换|对照两个并发 read（成功/失败）、调用 ID、结果、再次请求；宿主真编辑。未覆盖每个挂载命令和远程执行宿主。|
|安全边界|D sandbox、sandbox-policy、tools/src/index.ts:512–599、pipeline.ts:305–346、user-approval/src/index.ts:243–262|`dispatch.mjs` 使用 Agent 作用域 `setHosts`，只对根注册表可见的名称投影一次性执行能力。`tools.execute` 按真实名进入 pre → ask → guard → execute → post → result；额外规则走 `approval.request`，恢复取并集。`worker.mjs` 对直接、挂载、JS 桥三处锁定校验。|实测 `ohmydsh_execute` 允许不扩大权限，`write` 获批后 guard 仍拒绝、正常批准落盘、独立 read 拒绝、后处理脱敏替换、SDK 原生审批事件、额外规则续接、只读拒写。宿主检查的是名称和可观察 OMP 参数，非内置工具私有逻辑。任意脚本、扩展、工具内部系统调用不是逐语句拦截；Windows 沙箱为部分隔离，不是网络隔离。|
|消息和流式事件、重试|C session/agent-session-events.ts、session/settings.ts、session/agent-session.ts；D llm/src/types.ts|SDK 负责内层重试，仅 headless 关闭宿主 llm-retry；块、用量、终止原因回到 DSH|合成推理流，503 后恢复与原 SDK 对照。DSH 一步承载多个 OMP 步骤，不将每次重试和工具消息再写为宿主输入。|
|任务、并行、上下文隔离和回传|C task/、async/、task/settings.ts、modes/print-mode.ts|`task`、`wait` 使用上游，`waitForRunEnd`、`waitForIdle`；关闭 workerThreads、speculativeLaunch、crossInstance|真子任务隔离、回传。SDK 保留会话/内核，`/omp-jobs` 读取运行与近期任务；未证跨实例联络、超大批次、无人值守后台任务或 kill 后进程恢复。|
|会话存储与恢复|C session/session-manager.ts `create/open/flush/branch`、`MemorySessionStorage`|工作区、profile 校验，快照包含主 JSONL、分支游标、子记录、`local://` 与已发布 `agent://` 文件；临时写、flush、rename|独立进程恢复笔记、todo、分支、收据、子记录和结果；只读不恢复磁盘文件。非 DSH 事务，不承诺硬杀时未完成的步骤全部持久化。|
|截断与预算|C tools/read.ts、tools/streaming-output.ts、session/context-usage.ts、session/model-compaction-threshold.ts；A output-budget.ts、tokenizer.ts|内层使用 OMP 原生工具输出和令牌估算，不做二次定长裁剪。DSH 指定 maxTokens 时限制模型上限|10,000 行纯文本读取返回可续范围；非所有工具、计费模型、真实 tokenizer 和服务端缓存实测。|
|压缩触发、摘要与保留|C session/context-settings.ts、session/compaction/registry.ts:24–127、session/session-maintenance.ts；A compaction/compaction.ts|原生阈值、模型例外与异步策略交给 Session；`/omp-compact` 明确调用 `session.compact()`，持久化后继续|对照 soft 摘要续接；宿主测试合成 usage 51,000 超过 25,000 阈值自动压缩。默认候选顺序 remote → snapcompact → handoff → spotlight → shake → smolscan → soft；idle 默认为 spotlight → shake。未逐一验证全部路径、常驻空闲定时、远端原生压缩。DSH 的 `/compact` 不替代本命令。|
|技能、扩展与 MCP|C sdk.ts、extensibility/skills.ts、discovery/builtin.ts、mcp/|受信模式允许扩展、工具、LSP、MCP，禁用跨会话共享 daemon|合成技能、扩展、stdio 与 HTTP MCP 执行。未覆盖 OAuth、独立 SSE transport、插件市场、热加载，不继承用户全局配置。|
|模式、会话 UI 和外围命令|C modes/、commands/、slash-commands/、export/；D commands、sdk-jsonrpc-server、user-questions|原生终端、SDK stdio、工具对话框、状态与会话命令映射见下。|不启动独立 TUI，不替代 OMP 的 ACP/RPC 服务器、市场安装、登录向导、快捷键、独立 CLI、图表和桌面客户端。|

## 工具逐项核对

按 `C tools/registry.ts` 的 `BUILTIN_TOOLS`、`HIDDEN_TOOLS` 以及特殊入口核对。路径 `runtime.mjs → createAgentSession → resolveBuiltinToolPlan/createTools → A agent-loop.ts / C tools/tool-commands.ts / C eval/js/tool-bridge.ts → worker.mjs → dispatch.mjs`。`/omp-tools` 分开报告 active、mounted 和 registered，注册不等于已执行。文件均相对于 `C`。下文“手测”指同一隔离条件的 Windows 本地实机回环实验，不等于永久回归测试。优先保留上游工具输出和分支，未接外部服务不虚报成功。

|工具|上游实现/门控|验证及缺口|
|---|---|---|
|read|tools/read.ts、internal-urls/|对照文本、缺失路径、图片、skill URL、截断；其他协议未遍历。|
|security_scan|tools/security-scan.ts|仅无操作记录的状态查询和拒绝路径。|
|bash|tools/bash.ts、session/bash-runner.ts|宿主执行挂载的 stdio MCP，Windows 同时经过 `bash` 和 `pwsh` 两个身份。未覆盖 PTY、长驻服务。|
|edit|edit/settings.ts、utils/edit-mode.ts、edit/|sloppy 真改文件、hashline 请求对照；手测 patch、apply_patch、replace 均落盘 alpha→bravo；magic 只核对 schema；none 确认不提供 edit。|
|ast_grep / ast_edit|tools/ast-grep.ts、tools/ast-edit.ts|实际 AST 捕获、提议、应用、丢弃和错误回填。|
|ask|tools/ask.ts、sdk.ts:5531；D user-questions/src/index.ts:361|`OHMYDSH_INTERACTIVE=1` + SDK `capabilities.userQuestions`，`setToolUIContext` 映射 select/input/editor 至 `ctx.userQuestions.ask`；真实 RPC 单选 Blue 后 OMP 回填 blue。headless 无答复界面；图片回答等未映射。|
|debug|tools/debug.ts、dap/|原版完成协议；受限宿主 EPERM。|
|eval|tools/eval.ts、eval/js/tool-bridge.ts|JS 本地内核跨轮实测 42→84，`tool.read` 独立过宿主策略。此机 Python 3.14 私有安装目录下子进程启动返回 EPERM，未提权。|
|github / gitlab|tools/gh.ts、tools/gl.ts|命令返回流替身，非真实远程。|
|glob / grep / find|tools/glob.ts、tools/grep.ts、tools/jfind/|文件命中，find 显式启用并用本地 judge 验证。|
|lsp|lsp/、lsp/settings.ts|默认关闭，受信模式用本地协议服务实测受阻。|
|checkpoint / rewind|tools/checkpoint.ts、tools/registry.ts:778|受限名单只列 checkpoint 时实际出现 rewind；循环真实 checkpoint → read → rewind，之后请求包含保留报告。未退出 checkpoint 的模型会收到继续提醒，不等于跨进程断点。|
|context_notes / new_context|tools/context-notes.ts、session/session-maintenance.ts:2458,6690|实验性开关；笔记跨轮写读与显式换窗请求对照通过。|
|task / wait|task/、tools/wait.ts|真实子任务分派、显式 wait、在途子任务中断、异步回传和已完成子记录续读；未测 worker 池。|
|todo|tools/todo.ts|手测 init 后模型收到未完成提醒，done 后进度 1/1；`/omp-todo` 对接 `getTodoPhases`。|
|web_search|web/search/|本机回环 SearXNG；无真实外网搜索。|
|write|tools/write.ts、tools/file-mutation-queue.ts|宿主只读、审批不可用、显式拒绝、额外规则续接、明确允许后落盘和审计。|
|memory_edit / retain / recall / reflect|tools/memory-*.ts、memory-backend/|临时 mnemopi 后端的编辑、存取和无 LLM 综合。|
|learn / manage_skill|tools/learn.ts、tools/manage-skill.ts|临时库和受管技能。|
|think / yield / goal|tools/think.ts、tools/yield.ts、goals/|隐藏工具，按上表使用各自协议、目标及提交控制。|
|video_read|tools/video-read.ts|原生未绑定 ID 的错误回填，不是成功读取。|
|resolve / reject / propose / report_issue|tools/special-tools.ts、tools/resolve.ts、tools/report-issue-command.ts|实际提议和处理、回环报告。|
|browser / computer / image-gen / tts / vibe 等|tools/index.ts、tools/browser/、tools/computer/、tools/image-gen.ts、tools/tts.ts、tools/vibe.ts|这些导出不全是顶层内置工厂；依赖 SDK、后端和平台分支，未操作真实桌面、浏览器、媒体生成或外部账户。|

## 交互与模型边界的实证

|用户意图|DSH 路径 / 实测|不等价项|
|---|---|---|
|发现、体检、排错|`/help`、`/omp`、`/omp-help`、`/omp-status`。Windows 普通目录只读及默认模式可读；私有工作区 `ODSH_WORKSPACE`，私有 DSH_HOME `ODSH_PROFILE`，不发送模型请求。|启动器 `--help` 仍是原生静态文本；一般异常退出不能只凭退出码归因 ACL。|
|看进度、工具与确认|状态写 stderr；`/omp-audit` 读插件日志；sdk 原生 `approval/request` → allowed-once 或 rejected → DSH `approval/decided`，`user-question/ask` 传递选择。|`D tools.execute` 无外层 model step/log，真实审批写 DSH，会话内工具明细在插件审计，不伪造 DSH assistant 工具消息。未把 OMP 图片二进制交给 DSH 文本后处理。|
|终端交互|包内 `src/console.mjs` 只接 `dsh sdk`，ConPTY 中真实按键选择 2、审批 no/yes、写入、`/exit`。`README.md` 有原始交互脱敏摘录。|不是独立 OMP TUI；不重建用户桌面，终端示例以消息落定后显示为主。|
|浏览和导出|手测 `/omp-stats`、`/omp-context`、`/omp-copy`、`/omp-export`、`/omp-tree`、`/omp-branch ID`、`/omp-name 名称`。|返回文本或 JSON，未操作系统剪贴板；树切换仅 OMP，不改 DSH 会话树，未提供 HTML 主题。|
|切换设置与技能|`/omp-models`、`OHMYDSH_ROUTE`、SDK initialize.model；`/omp-thinking`、`/omp-skills`、`/omp-reload`、`/omp-tools`、`/omp-jobs`、`/omp-todo`。|模型切换按凭据另开上下文；刷新仅技能，不热加载任意代码，推理受模型支持约束。|
|持续对话和上下文|`test/sdk.mjs` 真实 JSON-RPC，JS 变量和历史跨轮可用，另一个工作区 EOF 后本会话的 PID 不变；`test/host.mjs` 对照并发摘要请求的完整 payload 多重集，主请求按序比较。|未逐一证明所有模型协议、动态工具、异步重试和第三方提示完全相同。|
|长任务与中断|`/omp-compact` 主动摘要、阈值自动压缩；SDK 复用 Session，`headless --session-id` 恢复，Ctrl+C 操作见 README。|DSH sdk-jsonrpc-server/src/server.ts:647–704 没有 session/cancel 方法；未强行替换启动器或取消所有外部子孙，不能从任意半步重新执行。|

结论：不是全量 1:1 声明。上游 TUI、远程服务、外部账户和未实测的工具路径仍是独立验收项。未修改 DSH 发行文件、用户配置、目录 ACL，未用全权限作为受限验证的替代。

## 0.3.0 离线验收（Windows x64，DSH 0.3.0-rc.3，Bun 1.4.4）

### 进程树

`test/lifecycle.py` 在专用 Windows Job 中观察测试进程及后代，完成 `read(README.md)` 并收到 `session/wait` 后触发断开。回环服务端确认首个请求没有随机标记，随后工具反馈包含标记。计时从触发开始到所持进程句柄全部退出，再检查 Job 成员；**观察后**才做清理。下表是候选代码一次实测，不是耗时保证。`H` = DeepSeek Harness.exe，`C` = conhost.exe，每行还包含一个 cmd.exe 和一个 bun.exe。0.3 多一个受管进程运行器，不按名称杀进程。

|触发|触发前|耗时|残留|
|---|---|---:|---:|
|直接 EOF|3H、2C|168 ms|0|
|wait 后 1.5 秒再 EOF|3H、2C|158 ms|0|
|显式 shutdown|3H、2C|159 ms|0|
|ConPTY 回到输入提示后仅终止 Node 客户端|1 Node、3H、1C|155 ms|0|
|仅终止主宿主（独立实机补验）|3H、2C|32 ms|0|

冻结 0.2.0 的 EOF 对照在等待上限内不退出；实测收到 end/close，重复调用 appExit 仍停留。修复版只监听 SDK 的传输关闭，不抢读 stdin、不替换宿主的退出流程。另测进行中 EOF 切断 SSE；非正常关闭不是提交中途写入的事务边界。

### 可执行清单和模型差分

`npm run test:host` 执行 `test/parity.mjs`，从未改写 SDK 导出的 `BUILTIN_TOOLS`（30）、`HIDDEN_TOOLS`（4）、`SPECIAL_TOOL_NAMES`（4）生成逐项报告。缺项或过时名称都会失败；`restricted=` 描述该次受限清单里的可见性，不代表该工具所有路径成功。未调用的后端标明原因。默认工具 schema SHA256 为 `f516f8d280d4f03dbb378511a40ac26ac3950c910670c8ff848b62cb15785faf`（仅本组合成模型）。

- 同一 OMP Session 对照 10 个先后独立的 headless 进程，20 条完整请求一致：glob、grep、ast_grep、context_notes 写/读、todo 建立/完成、local:// 写/读、缺失路径。修复前笔记重建多一条模型可见 custom 消息，local:// 读报不存在，切换分支后重启又恢复旧叶；修复后保留原会话可见性、游标和专属文件。子代理新进程可读已保存的历史，未承诺驻留计算或 `agent://` 活体复活。
- 主动压缩和阈值超限后续问均包含摘要；主请求逐字段比对，独立的并发摘要允许到达顺序不同。审批试验首个请求相同，无拦截 SDK 真实写文件，插件在 DSH 无答复时拒写且模型看到拒绝。拒绝不是工具成功。长任务中途取消不自动重放。

### 预设、压缩与历史隔离

`test/coexist.mjs` 实际执行无插件 `sdk` 模型切换：128000 窗口正常保留旧消息；目标窗口 128、输出预留 512 时零 POST，宿主报 `MODEL_SWITCH_COMPACTION_FAILED`；切回原路由，历史仍在，未再次发送失败输入。D compaction-basic/src/index.ts:191–214、351–369 在 pre-step 读取 `resolveModelInfo().context.contextWindow`。适配器现按实际描述提供嵌套容量，不臆造目录未知值，不接管或跳过 DSH 压缩。跨预设/宿主模型历史不兼容时插件独立拒绝，不能视为跨模式迁移成功。

额外设置 `OHMYDSH_FREEHAND_TGZ` 指向 SHA256 `1d479754240a9c2c10e911b9d7981f0cdfaaedca1b05a0c4e863af536640a294` 的原包 0.1.6，执行双顺序安装卸载。`sdk-preset` 新 ID 下标准、FreeHand、Oh-My-DSH 的同机合成请求分别有 32、1（bash）、11 个工具；换默认后旧 ID 仍按已记录预设恢复。仅 headless 另装、再移除 FreeHand 不阻止 sdk 调用。两者同在的目标 profile 中错配被拒，零模型请求；单独卸载一个后另一个的旧会话仍可执行。Web 只确认 `--dump-config` 有两个预设，不等于 GUI 验证。

同 HOME 但**目标只装 FreeHand**时另做了显式跨 profile 续接：旧 Oh-My-DSH 用户和助手文字进入对方请求，未见原始 read 随机值；反向进入装有 Oh-My-DSH 的目标时拒绝，零 POST，切回原路线仍有原文字、无失败输入。插件未挂载时无法拦截其他 profile 对共享宿主历史的读取。应按 README 使用独立 HOME、工作区和新 ID，不能只换模型或 profile。
