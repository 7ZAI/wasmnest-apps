# wasmnest-apps

**The WasmNest application repo — the single home of business semantics.**

WasmNest's desktop and Android hosts provide only mechanisms and security gates. Product capabilities — sessions, terminals, file transfer, AI, agent management — all live here as **wasm apps**, built independently and loaded by the host under explicit permissions. Product apps (`apps/`) and service-type wasm (`servers/`: auth center, runtime monitor, network config and other internal services) coexist in this repo under the same project shape, covered by the same project enumeration and build orchestration.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[![Rust](https://img.shields.io/badge/Rust-stable-DEA584?logo=rust&logoColor=white)](https://www.rust-lang.org)
[![WebAssembly](https://img.shields.io/badge/WebAssembly-Component-654FF0?logo=webassembly&logoColor=white)](https://component-model.bytecodealliance.org)

English | [简体中文](README.md)

## Apps (apps/)

| App (directory) | Plugin id | Ends | Capability |
| --- | --- | --- | --- |
| [BedCode](apps/bedcode/README.md) (`bedcode`) | `com.wasmnest.bedcode` | desktop + mobile | Desktop is the terminal session center (pairing/trust, session orchestration, task queue, agent integration); mobile is a remote terminal controller |
| [AI Chatbox](apps/ai-chatbox/README.md) (`ai-chatbox`) | `com.wasmnest.ai-chatbox` | desktop + mobile | Multi-provider AI chat: streaming output, multi-session management, JSONL conversation logs |
| [File Transfer](apps/file-transfer/README.md) (`file-transfer`) | `com.wasmnest.file-transfer` | desktop + mobile | LAN peer discovery, bidirectional transfer, resumable downloads and shared directories; one Rust artifact for both ends |
| [Lanbitou](apps/lanbitou/CHANGELOG.md) (`lanbitou`) | `com.wasmnest.lanbitou` | desktop | Lanbitou: a lightweight Markdown notepad with plain-text editing + live preview, auto-save, archiving and clipboard integration |

> Plugin ids match directory slugs (`com.wasmnest.<slug>`): `bedcode` maps to `com.wasmnest.bedcode` (renamed from the legacy id `com.wasmnest.terminal-session` on 2026-10-25). New apps always use `com.wasmnest.<slug>`.

## Services (servers/)

Service-type wasm: shared foundational capabilities for product apps, with assembly roles L1 (base service) / L2 (internal business) (`type: internal-business` in `plugin.json`). Project structure is fully isomorphic to apps.

| Service (directory) | Plugin id | Ends | Capability |
| --- | --- | --- | --- |
| [Auth Center](servers/auth-center/CHANGELOG.md) (`auth-center`) | `com.wasmnest.auth-center` | desktop | Auth center: the sole fail-closed arbiter for local inbound connections — pairing codes / QR / trust / first-connect confirmation / auth policies / biometric credentials, plus an auth record store and inter-app API surface consumed by BedCode, file-transfer, etc. |
| [Monitor](servers/monitor/CHANGELOG.md) (`monitor`) | `com.wasmnest.monitor` | desktop + mobile | Runtime monitoring: read-only view of runtime metrics for all loaded wasm apps (memory / calls / fuel / traps / authorization / backpressure) plus platform overview and threshold alerts |
| [Net Config](servers/net-config/CHANGELOG.md) (`net-config`) | `com.wasmnest.net-config` | desktop | Network config center: the cross-app single source of truth for tunneling config — relay address import, external-network registry, deployment text generation and address validation |

## App Shapes on Both Ends

The frontend shapes differ between desktop and mobile and must not be mixed (`servers/` projects follow the same):

| | Desktop | Mobile |
| --- | --- | --- |
| Entry | Root `App.tsx` + `nsh.json` (`nsh-ui/1`) | Root `App.tsx` + `nsh.json` (`nsh-ui/1`) |
| Shared layer | `shared/` (TSX UI / signal store / pure logic / i18n / own `ui` layer) | Same `shared/` as desktop |
| Build | `nsh build` + cargo wasm, output `bundle.js` | `nsh build` + cargo wasm, output `bundle.js` |
| Host relation | Loaded by the host as an NSH `AppView` | Loaded by the host as an NSH `AppView` |
| Preview | `node scripts/dev-host.js` (real host) | `node scripts/build.js --watch` (watch build) + host/emulator |
| Rust | Usually `wasm32-wasip3` emitting a Component directly | `wasm32-unknown-unknown` + platform componentizer |

**File Transfer is a dual-end single artifact**: `apps/file-transfer/{desktop,mobile}` contain only frontends; all Rust lives at app level under `apps/file-transfer/rust/`:

- `rust/core/`: shared business core (port traits + pure logic, zero SDK dependencies, native-testable).
- `rust/plugin/`: one crate shared by both ends; both build chains point at it.

## Repository Layout

```text
wasmnest-apps/
├─ apps/<slug>/desktop/            # Desktop app project (NSH TSX)
│  ├─ App.tsx + nsh.json + theme.json  # NSH entry / host capabilities / semantic tokens
│  ├─ plugin.json                  # Manifest: id / permissions / contributes / rustLibrary
│  ├─ ../shared/                   # Shared TSX UI / signal store / pure logic / i18n / own ui layer
│  ├─ rust/                        # WASM backend (file-transfer is the exception)
│  └─ scripts/build.js             # nsh build → cargo wasm → copy artifacts → inject wasmHash
├─ apps/<slug>/mobile/             # Mobile app project (same NSH shape)
│  ├─ plugin.json
│  ├─ App.tsx + nsh.json + theme.json
│  └─ rust/ (or sharedRustManifest)
├─ servers/<slug>/{desktop,mobile}/  # Service-type wasm projects (L1 / L2, same shape)
├─ apps/file-transfer/rust/{core,plugin}/
├─ scripts/
│  ├─ run-apps.mjs                 # Run one script across all projects serially (apps + servers)
│  ├─ package-plugins.mjs          # Build + package each plugin as a zip
│  ├─ host-runtime.mjs             # Desktop host runtime resolver (explicit → local host artifact → download cache)
│  ├─ fetch-host.mjs               # Host asset download / sha256 verification / extraction
│  ├─ lib/sdk-bin/bin/             # Vendored manifest-gen / manifest-validate / wasm-hash / permission vocabulary
│  ├─ tools/componentize/          # Vendored componentizer (+ --list-packages), zero npm deps
│  ├─ platform-paths.mjs           # Projects → platform resolver (WASMNEST_PLATFORM_ROOT)
│  ├─ plugin-wasm-config.mjs       # wasip3 target / pinned nightly / shared target dir

│  ├─ ci/                          # CI assembly: discover / build-app / app-info / set-app-version
│  └─ lib/projects.mjs             # Single source of truth for project enumeration (apps + servers)
├─ docs/                           # CODE-MAP / FRONTEND / BACKEND / CI / adr / agents / design
├─ .github/workflows/              # CI: ci.yml + app-build / app-release / app-build-reusable
├─ biome.json                      # Biome lint/format config
├─ scripts/biome/resource-access.grit  # Frontend resource-access red lines (GritQL)
├─ justfile                        # Root command entry (just + Biome, zero npm dependencies)
├─ GLOSSARY.md                     # Domain glossary
├─ host-runtime.lock.json          # Host runtime version lock
└─ .cargo/config.toml              # Shared target/wasm-apps + jobs=4 + sccache
```

**App projects have zero npm dependencies**: each project keeps only its `package.json` scripts entry (running `nsh` / `node scripts/build.js` / `cargo`). The root toolchain is `just` + Biome (Rust-native, no npm package manager or lockfiles); manifest / wasm-hash / componentize tools live in `scripts/lib/sdk-bin/` and `scripts/tools/componentize/`. The single source of truth for project enumeration is `scripts/lib/projects.mjs` — adding an app or service requires no script changes.

## Quick Start

### Prerequisites

- The four repos in a sibling layout; this repo reads platform paths from `../wasmnest` by default. The WIT contract source lives in `../wasmnest-lib`; app Rust backends depend on `wasmnest-plugin-api` from crates.io.
- Node.js ≥ 22 (only for `scripts/*.mjs` orchestration), `just`, and Biome `2.6.x` (Rust-native toolchain, zero npm dependencies).
- NSH CLI `0.9.x` (`nsh check` / `nsh test` / `nsh build`; CI installs it with `native-shell/setup-nsh@v1`).
- Rust stable + the `wasm32-wasip3` / `wasm32-unknown-unknown` targets; `sccache` is required (`.cargo/config.toml` forces `rustc-wrapper`).
- Running in a real desktop host requires the platform repo's desktop host.

### Install Git Hooks

```bash
just install-hooks
```

App projects have no npm dependencies, so no Node packages need to be installed.

### Test and Build

```bash
# Whole repo, serially per project (apps + servers)
just check                   # nsh check type check per project
just test-run
just build
just lint
just test-scripts            # scripts/ own unit tests (node --test)

# One project (BedCode desktop in this example)
cd apps/bedcode/desktop
nsh check
nsh test
node scripts/build.js
```

Desktop and mobile projects both write artifacts to their own `.build/plugins/<appId>/` by default (`nsh build` + cargo wasm); use `--out` to write into platform host resources explicitly.

### Debug in a Real Host

> The commands below start from the apps repo root.

```bash
# Platform repo: build a distributable host runtime (no platform source dependency)
cd ../wasmnest/wasmnest-desktop
nsh package --target linux

# Apps repo: load this project's artifact in a real host (every desktop project has dev-host)
cd ../../wasmnest-apps/apps/bedcode/desktop
node scripts/dev-host.js --host <host-artifact-dir>
```

Other desktop projects needing a real host likewise run `node scripts/dev-host.js --host <host-artifact-dir>` inside their own project. Mobile projects can start with `node scripts/build.js --watch` + a host/emulator.

## Common Commands

### App Repo Root

| Command | Purpose |
| --- | --- |
| `just test-run` | Run `test:run` per project serially (apps + servers; missing scripts print skip, never silently ignored) |
| `just build` | Build every project serially |
| `just check` | Run `nsh check` (TypeScript type check) per project serially |
| `just test-scripts` | `scripts/` own unit tests (node --test) |
| `just test-host` | Real-host integration tests (Xvfb + platform NSH host + desktop artifacts; see `docs/integration-testing.md`) |
| `just lint` | Biome lint + frontend resource-access lock (zero errors) |
| `just format` | Biome formatter over app frontends and root `shared/` (including `.tsx`) |
| `just install-hooks` | Install git hooks (`core.hooksPath` → `.githooks`) |
| `node scripts/run-apps.mjs <script> [--only=<group>/<slug>[/<end>]]` | Run one script across all projects, filterable by project / end (same entry as the CI matrix) |
| `node scripts/package-plugins.mjs --list` | Print the resolved plugin list |
| `node scripts/package-plugins.mjs --target <desktop\|mobile\|all> [--plugin <id>]` | Build, collect artifacts and zip each plugin |

### One Project

| Command | Purpose | Exception |
| --- | --- | --- |
| `nsh test` | That project's unit tests | — |
| `nsh check` | That project's type check | — |
| `node scripts/build.js` | Build (`nsh build` + cargo wasm) | — |
| `node scripts/build.js --frontend-only` / `--rust-only` | Desktop partial builds | Mobile has no partial scripts |
| `node scripts/build.js --watch` | Watch build | `bedcode/desktop` has no `dev` |
| `node scripts/dev-host.js` | Start a real desktop host inside the project | Every desktop project has it |
| `cargo test --manifest-path rust/Cargo.toml` | Native Rust tests for that project | For `file-transfer`, use the `rust/core` / `rust/plugin` manifests |

> `test:run` = `nsh test` (headless, one-shot; it does not watch). Projects no longer provide a duplicate `test` script.

## Cross-repo Boundaries

- Apps depend only on `wasmnest-plugin-api` / `wasmnest-plugin-api-mobile` from crates.io (exact versions) with **zero npm dependencies and zero host source imports**. The host frontend likewise never imports app source; it loads artifacts at runtime.
- WIT / ABI sources are not here: the core WIT lives in the capability repo, end composition and SDK artifacts in the platform repo. Contract changes do not happen in this repo.
- Each app owns its business sources of truth (private database / KV / registries); they are not pushed into the host kernel.
- Frontend code must not touch network / file / navigation primitives directly; resource access goes through the SDK and host permission gates.
- Adding, renaming or retiring an app or service also requires syncing the platform repo's registries, route table, lock lists and `release-manifest.json` (`servers/` entries carry `group: 'servers'`; full checklist in [`AGENTS.md`](AGENTS.md) §6).
- Platform locks read this repo's source: after the NSH migration, structural / style locks follow the platform repo's current tests. Adding, renaming or retiring a desktop service requires syncing the platform registries, route table and `release-manifest.json`, otherwise assembly fails.

## Documentation

| Need | Entry point |
| --- | --- |
| Decision criteria, hard constraints, commands and verification | [`AGENTS.md`](AGENTS.md) |
| Structure / project list / artifact flow | [`docs/CODE-MAP.md`](docs/CODE-MAP.md) |
| Frontend conventions (both ends / mount contract / preview / i18n) | [`docs/FRONTEND.md`](docs/FRONTEND.md) |
| Rust backend conventions (crates / commands / permissions / build) | [`docs/BACKEND.md`](docs/BACKEND.md) |
| CI (build, per-project releases, tag discipline) | [`docs/CI.md`](docs/CI.md) |
| Architecture decision records (ADR) | [`docs/adr/`](docs/adr/) |
| Agent collaboration conventions (domain / issues / triage) | [`docs/agents/`](docs/agents/) |
| Design documents (NAT traversal, etc.) | [`docs/design/`](docs/design/) |
| Domain glossary | [`GLOSSARY.md`](GLOSSARY.md) |
| Platform repo (hosts / SDKs / release-manifest) | [github.com/7ZAI/wasmnest](https://github.com/7ZAI/wasmnest) |
| Capability repo (engines / WIT sources) | [github.com/7ZAI/wasmnest-lib](https://github.com/7ZAI/wasmnest-lib) |
| Real cross-end integration tests | [github.com/7ZAI/wasmnest-test](https://github.com/7ZAI/wasmnest-test) |
| Shared conventions (git / comments / testing / versioning / issues) | Platform repo `docs/public/` |

## Development and Contributing

1. Read [`AGENTS.md`](AGENTS.md) and the platform repo's [`docs/public/`](https://github.com/7ZAI/wasmnest/tree/main/docs/public) first; business semantics stay in apps and are not pushed into the host.
2. Commit in small steps with the project slug as the commit scope; commit source only, never artifacts.
3. Frontend changes run that project's `test:run` (`nsh test`); Rust changes run that crate's `cargo test`. Changes touching macros, inter-app calls or build targets must also run a wasm-target build; interaction-surface changes also need visual verification in a real host (`node scripts/dev-host.js`).
4. CI is GitHub Actions (`.github/workflows/`, see [`docs/CI.md`](docs/CI.md)): verification means actually running local commands, the platform-side locks and CI — the three do not substitute for each other. Report what ran, what did not, and the risk.
5. Cross-session work is tracked in [GitHub Issues](https://github.com/7ZAI/wasmnest-apps/issues).

## Project Status

Early development, version line `0.0.1`. **Each project has its own version and release**: pushing a `<slug>-v<X.Y.Z>` tag triggers that project's CI build and release (version discipline in [`docs/CI.md`](docs/CI.md) §2); the whole-repo tag `apps-vX.Y.Z` is the version the platform repo's `release-manifest.json` assembles this repo from. Untagged local changes never enter a release assembly.

## License

[MIT](LICENSE) © 2026 7ZAI
