# GHCP Canvas Extensions

A few GitHub Copilot Canvas extensions for the Copilot app and CLI.

This repo is powered by [Squad v2](https://github.github.io/squad/): a team of AI agents that lives in the repo helps build and maintain it.

## What's a Canvas extension?

A Canvas extension is an `extension.mjs` file Copilot starts as a separate Node process. It serves a small UI on `127.0.0.1`, and Copilot shows that UI in a side panel. The Copilot SDK comes from the runtime, so there is no SDK dependency to install. Individual extensions may include development-only packages for tests or linting.

## Catalog

| Extension | Description | Folder |
| --- | --- | --- |
| **Squad Dashboard** | Fast, searchable live roster and token/AIU usage for [Squad v2](https://github.github.io/squad/), with native runtime health, backend-aware `squad_state` reads, provenance/history, workstreams and keyboard-accessible insight tabs. [Preview](docs/screenshots/squad-dashboard.png) · [Native v2 health](docs/screenshots/squad-dashboard-team.png). | [`extensions/squad-dashboard`](extensions/squad-dashboard/) |
| **Dagger Runs** | Local Dagger CI/CD runs with live progress (completed/running/pending spans, last telemetry), Started/Finished dates, nested waterfall timing, root-cause logs, cached work, external-terminal capture and durable history. | [`extensions/dagger-runs`](extensions/dagger-runs/) |

## Install

Fastest path: ask Copilot in the app:
> Install the extension from https://github.com/CarlosSardo/ghcp-canvas-extensions/tree/main/extensions/squad-dashboard

macOS / Linux, using `curl` and `tar`:

```sh
mkdir -p ~/.copilot/extensions && curl -fsSL https://codeload.github.com/CarlosSardo/ghcp-canvas-extensions/tar.gz/main | tar -xz -C ~/.copilot/extensions --strip-components=2 ghcp-canvas-extensions-main/extensions/squad-dashboard
```

Any OS with Node.js, using [degit](https://github.com/Rich-Harris/degit):

```sh
npx degit CarlosSardo/ghcp-canvas-extensions/extensions/squad-dashboard ~/.copilot/extensions/squad-dashboard
```

<details>
<summary>Windows (PowerShell)</summary>

```powershell
$ext = "$HOME/.copilot/extensions"; $tmp = Join-Path $env:TEMP 'ghcp-canvas-extensions'
Invoke-WebRequest https://codeload.github.com/CarlosSardo/ghcp-canvas-extensions/zip/refs/heads/main -OutFile "$tmp.zip" -UseBasicParsing
Expand-Archive "$tmp.zip" -DestinationPath $tmp -Force
New-Item -ItemType Directory -Force -Path $ext | Out-Null
Copy-Item "$tmp/ghcp-canvas-extensions-main/extensions/squad-dashboard" -Destination $ext -Recurse -Force
Remove-Item "$tmp.zip", $tmp -Recurse -Force
```

</details>

For project scope, use `.github/extensions` instead of `~/.copilot/extensions`, then commit the folder.

To update, re-run the command. With `degit`, add `--force`.

For gists, use the command palette: **Install extension from gist…** or **Share extension as gist…**.

## Open it

If you installed it by asking Copilot, extensions reload automatically. Otherwise, reload extensions by asking Copilot to "reload extensions", starting a new session, or using `/clear` in the CLI.

Then ask Copilot:
> Open the Squad Dashboard canvas

## Requirements

- A Copilot host that renders canvases, like the GitHub Copilot app.
- No runtime dependency installation.
- Node.js only if you use `degit` or run the tests.
- Optional for Squad Dashboard: an installed Squad v2 CLI for native health checks, and an already-connected `squad_state` MCP server for backend-aware state. Local Markdown teams work without either.

## Security

Extensions run locally as you, so skim the code before installing one. Squad Dashboard asks for no tokens, listens only on `127.0.0.1`, turns away requests with a non-loopback `Host` header, and won't answer API or event-stream requests from other origins.

## Contributing & license

New extensions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). It's [MIT licensed](LICENSE).

### Work with the Squad team

The existing team, routing, decisions and agent memories live in `.squad/`.
Squad CLI **2.0.0** requires Node.js **22.5+**; the npm package name remains
`@bradygaster/squad-cli` despite the move to [`github/squad`](https://github.com/github/squad).
No global install or extension runtime dependency is needed:

```sh
npx --yes @bradygaster/squad-cli@2.0.0 doctor
npx --yes @bradygaster/squad-cli@2.0.0 health --json
copilot --agent squad
```

In VS Code, select **Squad** in Copilot Chat. Restart existing Copilot sessions
after upgrading so they reload the coordinator and the version-pinned `squad_state`
MCP server in `.mcp.json`.

To refresh an existing checkout, run `npx --yes @bradygaster/squad-cli@2.0.0 upgrade`,
inspect the diff and any `*.local-backup` files, then run `doctor` and `health --json`
again. Do not reinitialize or recast this team. Markdown team configuration and the
local state backend remain supported in v2; converting to `squad.config.ts` or a
branch-backed state backend is optional, not part of this migration.

If you prefer an installed CLI, use `npm install -g @bradygaster/squad-cli@2.0.0`
on Node.js 22.5+, then run `squad upgrade`, `squad doctor` and `squad health --json`
from this repository. For a new repository only, run `squad init` instead of `upgrade`.

The v2 upgrade preserves casting originals under `.squad/casting/legacy-archive-*/`
and manages `registry.json`, `history.json` and `registry-history.commit.json` as a
consistent set. Commit them together; do not hand-edit one file in isolation.
See the official [installation and upgrade guide](https://github.github.io/squad/docs/get-started/installation/)
and [CLI reference](https://github.github.io/squad/docs/reference/cli/).

## Disclaimer

These extensions are provided "as is", without warranty of any kind, express or implied, including but not limited to the warranties of merchantability, fitness for a particular purpose and noninfringement. In no event shall the authors or copyright holders be liable for any claim, damages or other liability arising from, out of or in connection with the software or its use. Use these extensions at your own risk. The MIT License in [LICENSE](LICENSE) governs this software; this notice does not modify its terms.
