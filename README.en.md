# Oh-My-DSH

[中文](README.md) | **English**

Oh-My-DSH is an unofficial DeepSeek Harness (DSH) native plugin for [Oh My Pi](https://github.com/can1357/oh-my-pi) (19.8.2). It runs the Oh My Pi SDK main session inside a DSH-managed Bun subprocess—keeping Oh My Pi's agent loop, prompt system, and compaction—while routing tool calls and session permissions through DSH's sandbox and approval pipeline (without delegating to an external `omp` CLI).

> **0.7.0** adds opt-in Todo and image history for individual sessions (off by default) and automatic compaction diagnostics. Check `/omp-status` after upgrading. See [Advanced Reference](#advanced-reference-expand-as-needed) for independent routes.

## What It Does & How to Choose

- **Choose Oh-My-DSH** when you want the full **Oh My Pi 19.8.2 native loop, prompts, and toolset** (file read/write/edit, search, shell, subagents, conversation tree branching, OMP compaction) directly inside DSH while reusing your existing DSH models and approvals.
- **Choose [dsh-full-freehand](https://github.com/LanS10t/dsh-full-freehand)** when you specifically want **Microsoft FreeHand's agent loop and editable `transcript.json`**, or need its original Bash-only mode.
- Both plugins can be installed side by side in the same DSH profile—pick whichever preset you want when starting a new session.

## Install & First Run

### Prerequisites & First-Install Dependencies

- **DeepSeek Harness**: DSH Desktop with its bundled CLI `resources\runtime\cli\bin\dsh.cmd` (local test platform: Windows x64, DSH `0.3.0-rc.4`)
- **Node.js** `>= 22`
- **Bun** `>= 1.4.4` (the `bun` executable must be discoverable by the host; otherwise set `OHMYDSH_BUN` to the absolute path of `bun.exe` / `bun`)
- **Dependency resolution**: A bare `.tgz` does not bundle its dependency tree. First-time installation requires npm registry access (or an approved internal mirror) or pre-staged dependencies; bare-tarball fully offline install without a cache is not supported.

### 1. Install the Plugin

Save your work and fully quit the target host first. Use the bundled CLI to install or upgrade from the same Git source. Use `desktop` for Desktop rc.4, `web` for standalone Web, or `headless` / `sdk-preset` for CLI. Back up and record the previous commit before upgrading; do not hot-swap a running plugin.

```powershell
# $dsh: absolute path to DSH Desktop's bundled CLI (or `dsh.cmd` if on PATH)
$dsh = '<DSH Desktop install dir>\resources\runtime\cli\bin\dsh.cmd'
& $dsh plugin --profile desktop add github:LanS10t/Oh-My-DSH --ignore-scripts
```

> **Restart the target DSH host** after installing and start a new session so the plugin loads cleanly.

### 2. Start Your First Session

1. Restart DSH Desktop or standalone Web, click **New Session** and select a trusted workspace.
2. Select **Oh-My-DSH** from the mode menu above the composer. It is a preset (`ohmydsh`), not a model.
3. Keep the bottom-right model or click its name → **Model** and choose an existing DSH model. No extra provider, activation or API key is required. Start a new session for another preset.
4. Type `/omp-` to see commands. Try the help command below; a blank page may not display command receipts until the first ordinary message. Use `/omp-status` to check the sandbox and runtime.

```text
/omp-help
```

Then try a read-only task such as: `Read README.md and list the install and common commands.`

> **Security reminder**: When working on sensitive repositories, switching providers, or crossing trust boundaries, use a separate `DSH_HOME` and workspace, and start a **new session**. Do not resume an old session ID across different models or presets.

## Model Setup: Follow DSH, One-Click Import & Fine-Tuning

### Follow DSH vs. Pinning a Model Reference

| Mode | Behavior | When to use |
|---|---|---|
| **Follow DSH model (default)** | Uses whatever model is selected in the current DSH session and follows changes automatically. | Everyday use with zero extra setup. |
| **Import & pin reference** (`/omp-import`) | Pins the current DSH model reference (reference only—**no raw credentials are stored**). Keeps your pinned model even if DSH's default changes. | When you want a dedicated default model or overrides for Oh-My-DSH. |

- **List available models**: `/omp-models`
- **Switch or override model**: `/omp-model provider/model`
- **Return to following DSH**: `/omp-follow` also clears reasoning, temperature and output cap overrides. Other keys reset individually.
- The host picker still shows the DSH selection. Check `/omp-settings` for the effective model. Overrides persist for this plugin and profile from the next turn. Changing settings can restart the kernel; each provider/model pair resumes its own history. For another account on the same route use a new session and separate HOME. A custom task role sends task content to that provider.

> Wire protocols and authentication remain owned by the original DSH provider. Oh-My-DSH never stores or exports raw API keys. Settings are isolated per plugin and profile; when changing models, prefer separate sessions so prior history is not sent to an unintended provider.

## Sync Todo and read images to DSH history

**Off by default.** OMP can still run approved tools and send their results to the model without adding these cards to DSH. User uploads are unaffected.

1. Complete one ordinary turn. Run `/omp-sync` and expand its receipt. **Resuming, switching models or exporting a session may expose synced content, including sensitive information in images.**
2. If you agree, enter `/omp-sync on <six digits>` in the same session using the digits shown in the current receipt. `on` alone does not opt in. The setting survives restarts and model changes for this session only. New sessions start with sync off.
3. Only new, approved, successful top-level Todo states and images actually returned by `read` are synced. No backfill, file reread or duplicate execution. Cards omit task names, source paths and unrelated text. A denied or aborted turn does not publish its batch; this does not undo actions already taken.
4. `/omp-sync off` stops new records. **It does not delete** existing history or attachments. ZIP exports may include the images; Markdown may show only placeholders.

In chat, expand the completed turn, tool group and `todo` to see numbered states. A `read` row may show `{}` and attachment JSON. Open **Trajectory → read → Result → image** for the actual image. On rc.4, Trajectory may group tools from several turns under turn 1. **Use chat for the correct turn order.**

## Context Compaction & Resetting to Defaults

Oh-My-DSH manages Oh My Pi's own context and session tree:

- **Inspect context usage**: `/omp-context`. Both this command and `/omp-status` report the last automatic compaction outcome. Automatic compaction is enabled by default. Crossing a threshold is not a commit: OMP also considers history estimates and legal cut points. If fixed costs exceed 80% of the threshold, raise it or reduce always-on tools. If space remains tight after compaction, shorten the next input. Skips without savings, failures and cancellations do not mean a new summary was saved. Check the model service before trying manual compaction after a failure.
- **Compact with OMP**: `/omp-compact` (optionally add focus instructions such as `/omp-compact keep API changes and open items`; may make a model call, and DSH's built-in `/compact` does not replace it)
- **Check active tools**: `/omp-tools`
- **Tool discovery**: OMP mounts some tools (such as `ast_edit`, `debug` and `lsp`) as Bash commands by default. `/omp-tools` lists active, mounted and registered tools. Use `/omp-set tools.commands false` for direct declarations and `/omp-reset tools.commands` to restore native defaults. Web enables `ask` with the host question service. SDK clients implementing questions can opt in with `OHMYDSH_INTERACTIVE=1`. Project extensions and MCP are off by default.
- **Language services**: Check `/omp-status`, disable with `/omp-set lsp.enabled false`, or restore inheritance with `/omp-reset lsp.enabled`. **Windows DSH 0.3.0-rc.4 supports status only, not external language server startup**: the sandbox reports `partial`. Normal reads and writes do not require LSP.
- **Compaction methods**: Try `/omp-compact soft`, `/omp-set compaction.methodOrder ["snapcompact","soft"]` and `/omp-settings compaction`. A positive `thresholdTokens` takes priority; `-1` means automatic. The native default list includes `remote`, unavailable and not selectable on host-authorized routes. Short conversations can be too small to compact.

### Adjust Settings and Reset (Short Example)

Inspect, tweak, and reset supported OMP settings right inside the chat without editing profile files:

```text
# 1. Inspect the overview, or filter by group/key
/omp-settings
/omp-settings compaction

# 2. Lower auto-compaction threshold and disable grep temporarily
/omp-set compaction.thresholdPercent 75
/omp-set grep.enabled false

# 3. Reset a single key back to its default
/omp-reset grep.enabled
```

> Run `/omp-settings` in-session to view the full catalog of supported options (OMP 19.8.2 gated tools, prompts, compaction order and thresholds, tool behavior, subagents, loop and retry settings). For safety boundaries, cross-instance communication, host permissions, raw credentials, network endpoints, and TUI appearance options are intentionally not exposed.

## Common Commands

| Command | Purpose |
|---|---|
| `/omp-help` | Show available commands and usage |
| `/omp-import` | Pin the current DSH model reference (no credentials copied) |
| `/omp-models` | List available models |
| `/omp-model provider/model` | Switch or override the active model |
| `/omp-follow` | Resume following the current DSH model |
| `/omp-tools` | Show active tools for this session |
| `/omp-sync` · `/omp-sync off` | Inspect sync status and confirmation instructions · stop new records |
| `/omp-context` | Inspect context usage and the last automatic compaction outcome |
| `/omp-compact [focus]` | Compact context using Oh My Pi's summarizer |
| `/omp-settings [group or key]` | View active advanced settings |
| `/omp-set key JSONValue` | Set a single option (e.g. `/omp-set compaction.thresholdPercent 75`) |
| `/omp-reset key` | Restore a single option to its default |

> Run `/omp-help` inside the plugin for the complete list (including session tree navigation, stats, and audit commands).

## Notes & Limitations

- **Host and permission boundary**: DSH owns outer message queuing, sandboxing, and tool approvals. In restricted mode, the entire Bun runtime executes inside the DSH sandbox. This plugin is not a 1:1 replica of the full Oh My Pi CLI/TUI (no ACP/RPC, marketplace, or login wizard).
- **Stopping is not undo**: Canceling a turn does not roll back files already written to disk; use Git or backups to revert changes.
- **External services**: Restricted Windows hosts may block subprocess pipes such as DAP. Do not elevate. LSP ignores project definitions, plugins and local executables. No automatic downloads, post-write startup or workspace checks. Only explicit file requests with per-call approval in a confined sandbox reporting `full` may start a server. Unknown, `partial` and unrestricted modes cannot. The `full` path was not exercised on this machine.
- **Optional operator configuration**: On such a `full` backend only, set `OHMYDSH_LSP` before starting DSH to a JSON object with `path` (canonical absolute path outside the project and writable roots), `sha256` (approved 64-digit hex digest), `fileTypes` (e.g. `[".ts",".js"]`), and optionally `stdio:true` to append `--stdio`. Use an audited standalone executable that does not load project code, plugins or downloads. No scripts or links. Each invocation verifies the binary and stops it afterwards. `enableLsp:false` in `OHMYDSH_SDK` takes precedence over session settings.
- **Identity compatibility**: The package name and preset ID remain `ohmydsh` for existing users.

## Uninstall

Stop any active runs and close the target DSH instance first (removing the plugin **does not delete** your DSH session history):

```powershell
& $dsh plugin --profile desktop remove ohmydsh
```

---

## Advanced Reference (Expand as Needed)

<details>
<summary><strong>Legacy environment routes and local builds</strong></summary>

- **0.5.0 published release & legacy env routes**: On 0.5.0 or compatibility setups, explicit `ohmydsh/omp` routing is configured via `OHMYDSH_MODEL`, `OHMYDSH_API_KEY`, `OHMYDSH_ROUTES`, and `OHMYDSH_ROUTE` (along with `OHMYDSH_APPROVAL`, `OHMYDSH_BUN`, `OHMYDSH_STATE`). Starting in 0.6.0, reusing DSH models with `/omp-*` commands is recommended; explicit env routes remain for compatibility.
- **Private registry**: Pass `--registry=<approved npm registry>` during installation when using an internal mirror.
- **Offline preparation**: Extract the tarball to a dedicated directory on a connected machine of the same platform. Inside `package`, verify `package.json` and `npm-shrinkwrap.json`, then use an isolated npm cache and `npm --prefix . ci --ignore-scripts --no-audit --no-fund`. Check `npm --prefix . root` and the four direct `@oh-my-pi` versions (`19.8.2`). Where permitted, transfer the prepared directory to a stable, readable location. Run `& $dsh plugin --profile web add <absolute-package-directory> --offline --ignore-scripts`, restart and use `/omp-status`. Keep the linked directory in place. Never copy personal caches or credentials.
- **Build from source**: Clone the repo and run `npm ci --ignore-scripts`, `npm test`, and `npm run build`. The `.tgz` and `.sha256` are written to `dist/` and can be installed with `dsh plugin --profile <profile> add <path-to-tgz> --ignore-scripts`.
- **More details**: See [UPSTREAM.md](UPSTREAM.md) for pinned upstream hashes and load-time checks, and [MATRIX.md](MATRIX.md) for the capability and test coverage matrix.

</details>

## License & Attribution

- **Original contributions**: Original Oh-My-DSH work owned by or relicensed by LanS10t is licensed under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE) (`SPDX-License-Identifier: LicenseRef-MITNC-1.0`). This is a source-available license—not standard MIT and not an OSI-approved open-source license. Section 2 excludes Anthropic and specified affiliates, while not restricting independent users from choosing their own tools or services for their own non-Anthropic purposes.
- **Prior grants & upstream**: Copies previously distributed under MIT (including [the source prior to relicensing](https://github.com/LanS10t/Oh-My-DSH/tree/b970ef0af4f682d3606f7c1994536905fea2634b)) remain under MIT. Upstream source-matching fragments for [Oh My Pi v19.8.2](https://github.com/can1357/oh-my-pi/releases/tag/v19.8.2) remain under [MIT](LICENSE-MIT). Third-party dependencies are installed separately under their own licenses, and `google-ai-ultra` OAuth sign-in is not provided. See [NOTICE](NOTICE) and [UPSTREAM.md](UPSTREAM.md) for complete notices.
- **Disclaimer**: Unofficial plugin not affiliated with Oh My Pi or DeepSeek. DeepSeek Harness is installed separately by the user.
