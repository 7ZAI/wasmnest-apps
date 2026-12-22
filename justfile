# 应用仓统一入口（Rust 原生工具链：just + Biome；应用工程零 npm 依赖）
#
# 依赖：just、biome、nsh、cargo、node。首次 clone 后运行 `just install-hooks` 装好
# git hooks（core.hooksPath → .githooks）。

set shell := ["bash", "-euo", "pipefail", "-c"]

# 列出可用命令
default:
    @just --list

# 逐工程串行跑 nsh check（类型检查）；可追加 `--only=<group>/<slug>[/<end>]`
check *args:
    node scripts/run-apps.mjs check {{args}}

# 逐工程串行跑 nsh test（无头一次性执行）；缺 test:run 的工程打印 skip
test-run *args:
    node scripts/run-apps.mjs test:run {{args}}

# `just test` 别名
alias test := test-run

# 逐工程串行构建（node scripts/build.js → nsh build + cargo wasm）
build *args:
    node scripts/run-apps.mjs build {{args}}

# scripts/ 自身单测（node --test）
test-scripts:
    node --test scripts/__tests__/*.test.mjs

# 真实宿主集成测试（Xvfb + 平台仓 NSH 桌面宿主 + 各 desktop 产物）
test-host *args:
    node scripts/nsh-host-integration.mjs {{args}}

# Biome 静态检查 + 前端资源访问红线（0 error 口径；warning 不阻断）
lint *args:
    biome lint . {{args}}

# Biome 格式化（写回）
format *args:
    biome format --write . {{args}}

# 格式检查（不写回）
check-format *args:
    biome format . {{args}}

# 安装 git hooks（core.hooksPath 指向 .githooks）
install-hooks:
    git config core.hooksPath .githooks

# 本地 CI 等价门禁（类型检查 + scripts 单测 + Biome）
ci: check test-scripts lint
