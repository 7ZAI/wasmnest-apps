/**
 * Speech 移动端插件统一构建脚本（NSH 界面 + Rust wasm 后端）
 *
 * 串联：nsh build（bundle.js）→ cargo build (wasm32-wasip3) → 复制产物到
 * `.build/plugins/<appId>/`。
 */
import { execSync } from 'child_process'
import { createHash } from 'crypto'
import { cpSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { basename, dirname, join, relative, resolve, sep } from 'path'
import { fileURLToPath } from 'url'
import {
  WASM_TARGET,
  resolveCargoTargetDir,
  wasip3CargoEnv,
} from '../../../../scripts/plugin-wasm-config.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const ROOT = resolve(__dirname, '..')
const DEFAULT_PLUGINS_DIR = join('.build', 'plugins')
const PLUGIN_ID = 'com.wasmnest.assistant'
const RUST_LIB_NAME = 'wasmnest_plugin_assistant'

const DEBUG_MODE = !!process.env.WASMNEST_PLUGIN_DEBUG
const WASM_PROFILE = DEBUG_MODE ? 'debug' : 'release'
const RUST_MANIFEST = '../rust/plugin/Cargo.toml'
const CARGO_TARGET_DIR = resolveCargoTargetDir(ROOT, RUST_MANIFEST)
const WASM_PROFILE_DIR = `${CARGO_TARGET_DIR}/${WASM_TARGET}/${WASM_PROFILE}`

const argv = process.argv.slice(2)
function flagValue(flag) {
  const i = argv.indexOf(flag)
  return i !== -1 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null
}
const OUT_DIR_ARG = flagValue('--out')
const PLUGINS_DIR = resolve(ROOT, OUT_DIR_ARG || DEFAULT_PLUGINS_DIR)
const RESOURCES_DIR = resolve(PLUGINS_DIR, PLUGIN_ID)

function injectWasmHash(dir) {
  const manifestPath = join(dir, 'plugin.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'))
  const lib = typeof manifest.rustLibrary === 'string' ? manifest.rustLibrary.trim() : ''
  if (!lib) return
  const wasmFile = `${lib}.wasm`
  const wasmPath = join(dir, wasmFile)
  if (!existsSync(wasmPath)) {
    throw new Error(`manifest 声明 rustLibrary=${lib} 但产物缺少 ${wasmFile}`)
  }
  const hash = createHash('sha256').update(readFileSync(wasmPath)).digest('hex')
  if (manifest.wasmHash === hash) return
  manifest.wasmHash = hash
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf-8')
  console.log(`[build] injected wasmHash (${wasmFile} → ${hash})`)
}

function run(cmd, options = {}) {
  console.log(`[build] > ${cmd}`)
  try {
    execSync(cmd, { stdio: 'inherit', cwd: ROOT, ...options })
  } catch (e) {
    console.error(`[build] 命令失败: ${cmd} (cwd=${ROOT})`)
    throw e
  }
}

function preservePreviousWasm() {
  const prev = resolve(RESOURCES_DIR, `${RUST_LIB_NAME}.wasm`)
  if (!existsSync(prev)) return null
  const tmp = mkdtempSync(join(tmpdir(), 'wasmnest-wasm-keep-'))
  const kept = join(tmp, `${RUST_LIB_NAME}.wasm`)
  copyFileSync(prev, kept)
  return kept
}

function buildFrontend() {
  console.log('\n[build] ====== Building NSH interface (nsh build) ======')
  const distDir = resolve(ROOT, 'dist')
  rmSync(distDir, { recursive: true, force: true })
  mkdirSync(distDir, { recursive: true })
  run(`nsh build "${ROOT}" -o "${distDir}"`)
  if (!existsSync(resolve(distDir, 'bundle.js'))) {
    console.error('[build] ERROR: nsh build did not produce dist/bundle.js')
    process.exit(1)
  }
}

function buildRust() {
  console.log('\n[build] ====== Building Rust backend (WASM) ======')
  run(
    `cargo build --target ${WASM_TARGET} --target-dir "${CARGO_TARGET_DIR}" --no-default-features --features wasm --manifest-path ../rust/plugin/Cargo.toml${DEBUG_MODE ? '' : ' --release'}`,
    { env: wasip3CargoEnv() },
  )
}

function copyArtifacts(opts = {}) {
  console.log('\n[build] ====== Copying artifacts ======')
  const candidates = [
    resolve(WASM_PROFILE_DIR, `${RUST_LIB_NAME}.wasm`),
    resolve(
      ROOT,
      `${CARGO_TARGET_DIR}/${WASM_TARGET}/${DEBUG_MODE ? 'release' : 'debug'}`,
      `${RUST_LIB_NAME}.wasm`,
    ),
  ]
  if (opts.wasmRebuilt === false) {
    if (opts.keptWasm && existsSync(opts.keptWasm)) candidates.unshift(opts.keptWasm)
    candidates.unshift(resolve(RESOURCES_DIR, `${RUST_LIB_NAME}.wasm`))
  }
  const wasmSource = candidates.find((p) => existsSync(p))
  if (!wasmSource) {
    console.error(`[build] ERROR: WASM file not found at ${candidates.join(' or ')}`)
    process.exit(1)
  }

  let wasmKeep = wasmSource
  if (wasmSource.startsWith(RESOURCES_DIR + sep)) {
    const tmpDir = mkdtempSync(join(tmpdir(), 'wasmnest-wasm-keep-'))
    wasmKeep = join(tmpDir, basename(wasmSource))
    copyFileSync(wasmSource, wasmKeep)
  }

  if (existsSync(RESOURCES_DIR)) rmSync(RESOURCES_DIR, { recursive: true })
  mkdirSync(RESOURCES_DIR, { recursive: true })

  const distDir = resolve(ROOT, 'dist')
  cpSync(resolve(distDir, 'bundle.js'), resolve(RESOURCES_DIR, 'bundle.js'))
  if (existsSync(resolve(distDir, 'bundle.js.map'))) {
    cpSync(resolve(distDir, 'bundle.js.map'), resolve(RESOURCES_DIR, 'bundle.js.map'))
  }
  cpSync(resolve(ROOT, 'plugin.json'), resolve(RESOURCES_DIR, 'plugin.json'))
  const iconSrc = resolve(ROOT, 'icon.svg')
  if (existsSync(iconSrc)) cpSync(iconSrc, resolve(RESOURCES_DIR, 'icon.svg'))
  cpSync(wasmKeep, resolve(RESOURCES_DIR, `${RUST_LIB_NAME}.wasm`))
  console.log(`[build] Copied WASM: ${RUST_LIB_NAME}.wasm (from ${wasmSource})`)

  injectWasmHash(RESOURCES_DIR)
  console.log(`[build] Artifacts copied to: ${RESOURCES_DIR}`)
}

function collectWatchFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.nsh' || entry.name === 'dist' || entry.name === 'rust') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) collectWatchFiles(full, out)
    else if (entry.isFile() && /\.(tsx?|json|css)$/.test(entry.name)) out.push(full)
  }
  return out
}

function watchSignature() {
  const files = [
    ...collectWatchFiles(resolve(ROOT, 'src')),
    ...collectWatchFiles(resolve(ROOT, '..', 'shared')),
    ...collectWatchFiles(resolve(ROOT, '..', '..', '..', 'shared', 'nsh-sdk')),
    resolve(ROOT, 'App.tsx'),
    resolve(ROOT, 'nsh.json'),
    resolve(ROOT, 'theme.json'),
    resolve(ROOT, 'plugin.json'),
    resolve(ROOT, 'icon.svg'),
  ].filter((file) => existsSync(file))
  return files
    .map((file) => `${relative(ROOT, file)}:${statSync(file).mtimeMs}`)
    .sort()
    .join('|')
}

function startWatch() {
  console.log(`[build] watch mode: ${ROOT} → ${RESOURCES_DIR}（Ctrl+C 退出）`)
  let last = watchSignature()
  let timer = null
  setInterval(() => {
    const next = watchSignature()
    if (next === last) return
    last = next
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      try {
        const keptWasm = preservePreviousWasm()
        buildFrontend()
        copyArtifacts({ wasmRebuilt: false, keptWasm })
      } catch (e) {
        console.error(`[build] watch rebuild failed: ${e.message}`)
      }
    }, 300)
  }, 1000)
}

const watchMode = argv.includes('--watch')
const frontendOnly = argv.includes('--frontend-only')
const rustOnly = argv.includes('--rust-only')

if (watchMode) {
  startWatch()
} else if (frontendOnly) {
  const keptWasm = preservePreviousWasm()
  buildFrontend()
  copyArtifacts({ wasmRebuilt: false, keptWasm })
} else if (rustOnly) {
  buildRust()
  copyArtifacts()
} else {
  buildFrontend()
  buildRust()
  copyArtifacts()
}

if (!watchMode) {
  console.log('\n[build] ====== Build complete! ======')
}
