/**
 * 文件树的语言 / 图标单一注册表
 *
 * 一张表同时服务两个消费方：文件树图标取 `icon`，语法高亮取 `lang`。新增语言只
 * 改这里一处，避免图标与高亮各维护一张扩展名表而出现映射漂移。表内 `lang` 与
 * shiki 的语言 id 对齐，`null` 表示该类型不参与高亮（图片、锁文件等）。
 */

export type FileIconKind =
  | 'typescript'
  | 'javascript'
  | 'vue'
  | 'svelte'
  | 'python'
  | 'rust'
  | 'go'
  | 'java'
  | 'kotlin'
  | 'c'
  | 'cpp'
  | 'csharp'
  | 'ruby'
  | 'php'
  | 'swift'
  | 'html'
  | 'css'
  | 'scss'
  | 'less'
  | 'json'
  | 'yaml'
  | 'toml'
  | 'ini'
  | 'markdown'
  | 'shell'
  | 'powershell'
  | 'sql'
  | 'xml'
  | 'graphql'
  | 'image'
  | 'config'
  | 'lock'
  | 'generic'

export interface FileKindEntry {
  /** 语言族标识，与 `FileIconKind` 同名，便于排查映射 */
  id: string
  /** shiki 语言 id；null = 不参与高亮 */
  lang: string | null
  icon: FileIconKind
  /** 小写扩展名（不含点，允许复合后缀如 `d.ts`） */
  exts: readonly string[]
  /** 整名匹配（优先级最高，大小写不敏感） */
  files?: readonly string[]
  /** 名称前缀匹配（如 `.env.local`、`tsconfig.node.json`） */
  prefixes?: readonly string[]
}

const SCRIPT = ['sh', 'bash', 'zsh', 'fish']
const IMAGES = ['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico', 'bmp', 'avif']

export const FILE_KINDS: readonly FileKindEntry[] = [
  // 构建 / 配置文件：整名优先，避免被扩展名规则抢走
  {
    id: 'dockerfile',
    lang: 'dockerfile',
    icon: 'config',
    exts: [],
    files: ['dockerfile', 'containerfile'],
  },
  {
    id: 'makefile',
    lang: 'makefile',
    icon: 'config',
    exts: ['mk'],
    files: ['makefile', 'gnumakefile'],
  },
  {
    id: 'config-toml',
    lang: 'toml',
    icon: 'config',
    exts: [],
    files: ['cargo.toml'],
  },
  {
    id: 'config-json',
    lang: 'json',
    icon: 'config',
    exts: [],
    files: ['package.json', 'tsconfig.json'],
    prefixes: ['tsconfig'],
  },
  {
    id: 'config-dot',
    lang: null,
    icon: 'config',
    exts: [],
    files: ['.gitignore', '.dockerignore', '.npmrc', '.nvmrc', '.editorconfig'],
    prefixes: ['.env'],
  },
  {
    id: 'lock',
    lang: null,
    icon: 'lock',
    exts: ['lock', 'lock.json'],
    files: ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock'],
  },

  // 编程语言
  { id: 'typescript', lang: 'typescript', icon: 'typescript', exts: ['ts', 'tsx', 'mts', 'cts'] },
  { id: 'javascript', lang: 'javascript', icon: 'javascript', exts: ['js', 'jsx', 'mjs', 'cjs'] },
  { id: 'vue', lang: 'vue', icon: 'vue', exts: ['vue'] },
  { id: 'svelte', lang: 'svelte', icon: 'svelte', exts: ['svelte'] },
  { id: 'python', lang: 'python', icon: 'python', exts: ['py', 'pyi', 'pyw'] },
  { id: 'rust', lang: 'rust', icon: 'rust', exts: ['rs'] },
  { id: 'go', lang: 'go', icon: 'go', exts: ['go'] },
  { id: 'java', lang: 'java', icon: 'java', exts: ['java'] },
  { id: 'kotlin', lang: 'kotlin', icon: 'kotlin', exts: ['kt', 'kts'] },
  { id: 'c', lang: 'c', icon: 'c', exts: ['c', 'h'] },
  { id: 'cpp', lang: 'cpp', icon: 'cpp', exts: ['cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx'] },
  { id: 'csharp', lang: 'csharp', icon: 'csharp', exts: ['cs'] },
  { id: 'ruby', lang: 'ruby', icon: 'ruby', exts: ['rb'] },
  { id: 'php', lang: 'php', icon: 'php', exts: ['php'] },
  { id: 'swift', lang: 'swift', icon: 'swift', exts: ['swift'] },

  // Web 与样式
  { id: 'html', lang: 'html', icon: 'html', exts: ['html', 'htm'] },
  { id: 'css', lang: 'css', icon: 'css', exts: ['css'] },
  { id: 'scss', lang: 'scss', icon: 'scss', exts: ['scss', 'sass'] },
  { id: 'less', lang: 'less', icon: 'less', exts: ['less'] },

  // 数据与配置
  { id: 'json', lang: 'json', icon: 'json', exts: ['json', 'jsonc'] },
  { id: 'yaml', lang: 'yaml', icon: 'yaml', exts: ['yaml', 'yml'] },
  { id: 'toml', lang: 'toml', icon: 'toml', exts: ['toml'] },
  { id: 'ini', lang: 'ini', icon: 'ini', exts: ['ini', 'cfg', 'conf'] },

  // 文档与脚本
  { id: 'markdown', lang: 'markdown', icon: 'markdown', exts: ['md', 'mdx'] },
  { id: 'shell', lang: 'shellscript', icon: 'shell', exts: SCRIPT },
  { id: 'powershell', lang: 'powershell', icon: 'powershell', exts: ['ps1', 'psm1'] },
  { id: 'sql', lang: 'sql', icon: 'sql', exts: ['sql'] },
  { id: 'xml', lang: 'xml', icon: 'xml', exts: ['xml', 'xsd', 'xsl', 'xslt'] },
  { id: 'graphql', lang: 'graphql', icon: 'graphql', exts: ['graphql', 'gql'] },

  // 非源码
  { id: 'image', lang: null, icon: 'image', exts: IMAGES },
]

function normalize(name: string): string {
  return name.trim().toLowerCase()
}

/** 生成从长到短的后缀候选：`a.d.ts` → `d.ts`、`ts` */
function suffixCandidates(name: string): string[] {
  const lower = normalize(name)
  const parts = lower.split('.')
  const candidates: string[] = []
  for (let i = 1; i < parts.length; i += 1) {
    candidates.push(parts.slice(i).join('.'))
  }
  return candidates
}

function matchByExtension(name: string): FileKindEntry | undefined {
  for (const suffix of suffixCandidates(name)) {
    const hit = FILE_KINDS.find((entry) => entry.exts.includes(suffix))
    if (hit) return hit
  }
  return undefined
}

/**
 * 解析文件名对应的注册表条目。匹配顺序：整名 → 前缀 → 扩展名（最长后缀优先）。
 * 空名 / 未知扩展统一回落到 `generic`，不抛错。
 */
export function resolveFileKind(filename: string): FileKindEntry | undefined {
  const name = normalize(filename)
  if (!name) return undefined

  const byFile = FILE_KINDS.find((entry) =>
    (entry.files ?? []).some((file) => file.toLowerCase() === name),
  )
  if (byFile) return byFile

  const byPrefix = FILE_KINDS.find((entry) =>
    (entry.prefixes ?? []).some((prefix) => name.startsWith(prefix.toLowerCase())),
  )
  if (byPrefix) return byPrefix

  return matchByExtension(name)
}

/** 文件名 → shiki 语言 id；未知 / 无后缀返回 null */
export function getLangByFilename(filename: string): string | null {
  return resolveFileKind(filename)?.lang ?? null
}

/** 文件名 → 文件树图标类型；未知 / 无后缀回落 generic */
export function resolveFileIcon(filename: string): FileIconKind {
  return resolveFileKind(filename)?.icon ?? 'generic'
}

/**
 * 是否为 Markdown 文档（`.md` / `.mdx`）
 *
 * 工程文件视图据此决定打开时默认进入渲染预览，而不是源码行视图。
 */
export function isMarkdownFilename(filename: string): boolean {
  return resolveFileKind(filename)?.id === 'markdown'
}

/** 视图层语义别名 */
export const getFileIcon = resolveFileIcon
