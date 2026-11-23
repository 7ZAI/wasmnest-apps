/**
 * 设备与配对域取数与编排（票 14）
 *
 * 取数红线（spec D2）：只经 PluginContext（commands / storage / i18n / events）与
 * 插件命令通道（宿主插件面 invoke 桥 → 本插件 WASM `command.invoke`）——
 * **禁止**直调宿主领域命令（`generate_pairing_code` / `list_paired_devices` 等，
 * 那层门面是宿主 UI 的兼容接缝，插件工程契约测试 C4 强校验）。
 *
 * 职责边界（spec D3）：配对编排（生成 / 展示 / 失效清除）、设备列表组织
 * （在线判定 + 排序）、网络信息（端口 + 本地 IPv4 + 用户选择的 host）全在本模块；
 * 语义真源仍在内核（配对码状态机在插件、配对记录在内核 `pairings` 表经原语读写）。
 *
 * 宿主事件（device:connected / device:disconnected / pairing-code-generated /
 * qr-token-consumed）经 `context.events.on` 订阅——该通道由宿主 `pluginEvents`
 * 同时桥接 Tauri `listen()`，是本插件感知后端事件推进的唯一路径。
 *
 * 事件名契约：设备上下线事件由本插件 wasm 侧自发布（`events.rs` 的
 * `EVENT_DEVICE_CONNECTED`/`EVENT_DEVICE_DISCONNECTED`，名字带冒号与
 * `task:status-changed` 等 SDK 常量同风格）；配对/QR/reauth 签发成功也发同名
 * `device:connected`。**订阅 key 必须与 wasm 侧 `emit_event` 逐字一致**（宿主
 * 原样透传事件名，无映射）——用旧连字符名 `device-connected` 会导致在线事件
 * 永远收不到（历史连接不进在线区）且断开事件丢失（在线残留）。
 */
import { COMMANDS } from '@/commands'
import { invokeCommand } from '@/commands/invoke'
import { computed, ref, type ComputedRef, type Ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import {
  buildPairUri,
  buildQrPayload,
  PairingPayloadError,
  type PairingPayloadErrorReason,
  type PairingPeerInfo,
} from '@/utils/pairingPayload'

/** 配对码信息（插件命令面回执，与宿主 `PairingCodeInfo` 逐字同形） */
export interface PairingCodeInfo {
  code: string
  created_at: string
  expires_in: number
}

/** 已配对设备（插件命令面 `session.devices.paired-list` 元素，camelCase） */
export interface PairedDeviceInfo {
  id: string
  deviceName: string
  deviceFingerprint: string
  address?: string | null
  pairedAt: string
  lastSeen?: string | null
  connectCount: number
}

/** 网络信息（端口 + 本机可访问 IPv4 列表） */
export interface LocalNetworkInfo {
  port: number
  addresses: string[]
}

/** QR 连接信息（扫码载荷三要素 + 剩余秒 + 可选 peer 隧道扩展） */
export interface QrConnectionInfo {
  host: string
  port: number
  token: string
  remainingSecs: number
  /** T08：宿主隧道状态投影；缺省 = 后端尚未提供，载荷保持 v1 */
  peer?: PairingPeerInfo | null
  /**
   * T08：`peer` 生产失败的显性原因（后端不产出残缺 `peer` 时给出）
   *
   * 非空 = 载荷退回 v1（仅内网可配对），界面必须展示原因，不得静默当作「正常」。
   */
  peerError?: string | null
  /** T18：中继配置降级原因（中心不可用 / 注册表读不到）；非空 = 界面必须提示 */
  relayError?: string | null
  /** T18：业务注册表显式关闭外网 → 载荷只含 LAN 地址 */
  wanDisabledByPolicy?: boolean
}

/** 插件存储键：用户选择的对外 IP（宿主 `AppConfig.network.qr_host` 的插件侧承接） */
const QR_HOST_STORAGE_KEY = 'pairing.qrHost'

/** QR 载荷模式：局域网（v1 三要素）/ 外网（含隧道 peer 的 v3 紧凑载荷） */
export type QrMode = 'lan' | 'wan'

/** 轮换结果（`kid` = 代次标识，**不含任何密钥材料**——凭据红线） */
export interface RotateKeyResult {
  rotated: boolean
  kid: string
  previousKid?: string | null
}

/**
 * 认证中心就位状态（读本插件 activate 末尾那次注册的结果）
 *
 * 不导出：只在 composable 内部使用（调用方拿结构值用，不按名引用类型），
 * 多一个 `export` 就多一个无消费者的公开面（knip 会报）。
 */
interface AuthCenterStatus {
  registered: boolean
  centerId?: string
  error?: string
}

/** 宿主事件载荷（仅取 fingerprint） */
interface DeviceEventPayload {
  fingerprint?: string
}

/** 后端推送的配对码事件载荷 */
interface PairingCodeEventPayload {
  code: string
  expires_in: number
  device_name?: string
}

export function useDeviceCenter(context: PluginContext) {
  // ==================== 配对码 ====================
  const pairingCode = ref<PairingCodeInfo | null>(null)
  const remainingSeconds = ref(0)
  const isGenerating = ref(false)

  // ==================== QR ====================
  const qrData = ref<QrConnectionInfo | null>(null)
  const qrRemainingSeconds = ref(0)
  const isQrLoading = ref(false)
  /**
   * 外网（隧道）载荷组装失败原因（peer 信息残缺 / 地址不可拨号）；null = 无错误
   *
   * 只作用于「外网」侧：局域网载荷（v1 三要素）与 peer 无关，不受其影响
   * （peer 故障不得连坐局域网出码——修复「隧道地址不可拨号 → 完全无法生成二维码」）。
   */
  const qrWanError = ref<PairingPayloadErrorReason | null>(null)
  /**
   * 隧道 `peer` 生产失败原因（T08）
   *
   * 与 `qrWanError` 分开：`qrWanError` = peer **存在**但残缺导致外网载荷组装失败；
   * `qrPeerError` = 后端**没产出** peer（隧道不可用，外网码不存在，载荷退回 v1）。
   */
  const qrPeerError = computed(() => qrData.value?.peerError ?? null)
  /** T18：QR 载荷里的中继降级原因（不能是死字段） */
  const qrRelayError = computed(() => qrData.value?.relayError ?? null)
  /** T18：业务注册表关闭外网 → 二维码只含 LAN 地址 */
  const qrWanDisabled = computed(() => qrData.value?.wanDisabledByPolicy === true)
  const hasQr = computed(() => qrData.value !== null && qrRemainingSeconds.value > 0)
  /**
   * 外网 Tab 可出码：存在隧道 `peer` 且 v3 载荷可完整组装。
   *
   * peer 缺省时载荷虽能按 v1 组装，但那不是「内网穿透」码——外网 Tab 不出码，
   * 只展示原因（`qrPeerError` 未产出 / `qrWanError` 组装失败）。
   */
  const hasWanQr = computed(() => {
    const data = qrData.value
    if (!data?.peer) return false
    try {
      buildQrPayload(data)
      return true
    } catch {
      return false
    }
  })

  // ==================== 设备列表 ====================
  const devices = ref<PairedDeviceInfo[]>([])
  const isLoading = ref(false)
  /** 实时在线设备指纹（来自 device:connected / device:disconnected 事件） */
  const onlineFingerprints = ref<Set<string>>(new Set())

  // ==================== 网络信息 ====================
  const port = ref(0)
  const addresses = ref<string[]>([])
  const selectedHost = ref<string | null>(null)
  const ipOptions = computed(() => addresses.value.map((ip) => ({ value: ip, label: ip })))

  const onlineDevices = computed<PairedDeviceInfo[]>(() =>
    devices.value.filter((d) => onlineFingerprints.value.has(d.deviceFingerprint)),
  )
  const offlineDevices = computed<PairedDeviceInfo[]>(() =>
    devices.value.filter((d) => !onlineFingerprints.value.has(d.deviceFingerprint)),
  )

  let codeTimer: ReturnType<typeof setInterval> | null = null
  let qrTimer: ReturnType<typeof setInterval> | null = null
  const disposables: { dispose(): void }[] = []

  // ==================== 网络信息 ====================

  /**
   * 读取网络信息：端口取内核运行端口，地址列表取宿主网卡枚举；
   * 用户选择的 host 落插件存储（缺省自动选第一个可用 IPv4，与宿主原行为一致）。
   *
   * **存储值只是候选、不是事实**：本机 IPv4 会随 DHCP 续租 / 换网卡 / 换网络整体变化，
   * 上一次写下的选择今天可能已是死地址。若直接采信它，工具栏会显示连不上的 IP，
   * 而该 host 又会被塞进 QR 载荷 → 手机扫码必失败（2026-10-15 现场：存储里是旧网段
   * `192.168.1.5`，当前网卡只有 `10.62.87.120`，页面却一直显示 `192.168.1.5:8767`）。
   * 因此每次读取（启动 / 切回页面 / 刷新）都用当次枚举结果校正：
   * - 存储值仍在当前枚举内 → 保留（多网卡下尊重用户手选，且该值本身就是当前可用地址）
   * - 已不在枚举内 → 回落当前首个可用地址并覆写存储
   * - 一个可用地址都没有 → 置空（页面显示「未选择」）并清掉存储里的死值
   */
  async function loadNetwork(): Promise<void> {
    const info = (await invokeCommand(context, COMMANDS.SESSION_NETWORK_INFO, {})) as
      | LocalNetworkInfo
      | undefined
    port.value = info?.port ?? 0
    addresses.value = Array.isArray(info?.addresses) ? info.addresses : []

    const stored = await context.storage.get<string>(QR_HOST_STORAGE_KEY)
    if (stored && addresses.value.includes(stored)) {
      selectedHost.value = stored
      return
    }
    selectedHost.value = addresses.value[0] ?? null
    if (selectedHost.value) {
      await context.storage.set(QR_HOST_STORAGE_KEY, selectedHost.value)
    } else if (stored !== undefined) {
      await context.storage.delete(QR_HOST_STORAGE_KEY)
    }
  }

  /** 选择对外 IP（写入插件存储；QR 载荷随之变化） */
  async function selectHost(ip: string): Promise<void> {
    if (!ip) return
    selectedHost.value = ip
    await context.storage.set(QR_HOST_STORAGE_KEY, ip)
  }

  // ==================== 配对码 ====================

  function stopCodeCountdown(): void {
    if (codeTimer !== null) {
      clearInterval(codeTimer)
      codeTimer = null
    }
  }

  /** 配对码倒计时；到期清除后端状态（宿主原语义：过期即清） */
  function startCodeCountdown(): void {
    stopCodeCountdown()
    codeTimer = setInterval(() => {
      if (remainingSeconds.value > 0) {
        remainingSeconds.value--
        return
      }
      stopCodeCountdown()
      void clearCode()
    }, 1000)
  }

  /** 生成配对码（TTL 由插件后端按认证域设置读取） */
  async function generateCode(): Promise<PairingCodeInfo | null> {
    isGenerating.value = true
    try {
      const info = (await invokeCommand(context, COMMANDS.SESSION_PAIRING_GENERATE, {})) as
        | PairingCodeInfo
        | null
      pairingCode.value = info ?? null
      if (info) {
        remainingSeconds.value = info.expires_in
        startCodeCountdown()
      }
      return info ?? null
    } finally {
      isGenerating.value = false
    }
  }

  /** 恢复当前有效配对码（进入页面时调用）→ 是否有活跃码 */
  async function restoreCode(): Promise<boolean> {
    const info = (await invokeCommand(context, COMMANDS.SESSION_PAIRING_STATUS, {})) as
      | PairingCodeInfo
      | null
    if (info && info.code) {
      pairingCode.value = info
      remainingSeconds.value = info.expires_in
      startCodeCountdown()
      return true
    }
    return false
  }

  /** 清除配对码（用户取消 / 过期 / 设备已接入） */
  async function clearCode(): Promise<void> {
    stopCodeCountdown()
    pairingCode.value = null
    remainingSeconds.value = 0
    await invokeCommand(context, COMMANDS.SESSION_PAIRING_CLEAR, {})
  }

  // ==================== QR ====================

  function stopQrCountdown(): void {
    if (qrTimer !== null) {
      clearInterval(qrTimer)
      qrTimer = null
    }
  }

  function startQrCountdown(): void {
    stopQrCountdown()
    qrTimer = setInterval(() => {
      if (qrRemainingSeconds.value > 0) {
        qrRemainingSeconds.value--
        return
      }
      stopQrCountdown()
      qrData.value = null
    }, 1000)
  }

  /**
   * 接受一份 QR 连接信息：先验证局域网载荷可组装，再按外网能力记录失败原因。
   *
   * 局域网载荷（v1 三要素）与 `peer` 无关——三要素在就落状态、起倒计时；
   * 外网载荷（v3 含 `peer`）组装失败只记录 `qrWanError`，**不阻断**出码：
   * peer 故障时用户仍可用局域网码，外网侧的显性提示由界面承担（不静默、不假装）。
   */
  function applyQrInfo(info: QrConnectionInfo | null): boolean {
    if (!info) {
      qrData.value = null
      qrWanError.value = null
      return false
    }
    try {
      buildQrPayload({ ...info, peer: null })
    } catch (e) {
      qrData.value = null
      qrWanError.value = e instanceof PairingPayloadError ? e.reason : 'peer-incomplete'
      return false
    }
    // 外网载荷：peer 存在但残缺 / 不可拨 → 只记录原因，局域网码照常出
    qrWanError.value = null
    if (info.peer) {
      try {
        buildQrPayload(info)
      } catch (e) {
        qrWanError.value = e instanceof PairingPayloadError ? e.reason : 'peer-incomplete'
      }
    }
    qrData.value = info
    qrRemainingSeconds.value = info.remainingSecs
    startQrCountdown()
    return true
  }

  /** 生成二维码连接信息（token 生成 + host/port 组装，端口取内核运行端口） */
  async function generateQr(host?: string): Promise<void> {
    isQrLoading.value = true
    try {
      const info = (await invokeCommand(context, COMMANDS.SESSION_QR_GENERATE, {
        host: host ?? selectedHost.value ?? undefined,
      })) as QrConnectionInfo | null
      applyQrInfo(info)
    } finally {
      isQrLoading.value = false
    }
  }

  /** 恢复现有二维码（不重新生成）→ 是否恢复成功 */
  async function restoreQr(host?: string): Promise<boolean> {
    const info = (await invokeCommand(context, COMMANDS.SESSION_QR_INFO, {
      host: host ?? selectedHost.value ?? undefined,
    })) as QrConnectionInfo | null
    if (info && info.token) {
      return applyQrInfo(info)
    }
    qrWanError.value = null
    return false
  }

  /** 清除二维码 */
  async function clearQr(): Promise<void> {
    stopQrCountdown()
    qrData.value = null
    qrRemainingSeconds.value = 0
    qrWanError.value = null
    await invokeCommand(context, COMMANDS.SESSION_QR_CLEAR, {})
  }

  /**
   * 扫码载荷（按模式）：
   * - `lan`：v1 三要素 `{host, port, token}`（与 peer 无关，始终可组装）；
   * - `wan`：含 `peer` 的 v3 紧凑隧道载荷（peer 残缺 / 不可拨时返回 null）。
   */
  function qrPayload(mode: QrMode = 'lan'): string | null {
    const data = qrData.value
    if (!data) return null
    try {
      return buildQrPayload(mode === 'wan' ? data : { ...data, peer: null })
    } catch {
      // generateQr / restoreQr 已置 qrWanError；这里不再重复报错，避免渲染期抛异常
      return null
    }
  }

  /**
   * 连接串形态（无摄像头场景；与 QR 同一载荷、同一校验，按模式取）
   *
   * 与 {@link qrPayload} 同口径：组装失败返回 null，不在调用点抛异常
   * （`qrWanError` 已由 applyQrInfo 置位，界面走显性错误文案）。
   */
  function qrPairUri(mode: QrMode = 'lan'): string | null {
    const data = qrData.value
    if (!data) return null
    try {
      return buildPairUri(mode === 'wan' ? data : { ...data, peer: null })
    } catch {
      return null
    }
  }

  // ==================== 设备列表 ====================

  /** 已配对设备列表（活跃记录；排序与展示组织在本插件侧） */
  async function loadDevices(): Promise<void> {
    isLoading.value = true
    try {
      const list = (await invokeCommand(context, COMMANDS.SESSION_DEVICES_PAIRED_LIST, {})) as
        | PairedDeviceInfo[]
        | undefined
      devices.value = Array.isArray(list) ? list : []
    } finally {
      isLoading.value = false
    }
  }

  /** 移除设备（撤销信任：真源内核 `pairings` 表经插件后端写，行为与今天一致） */
  async function removeDevice(deviceId: string): Promise<void> {
    await invokeCommand(context, COMMANDS.SESSION_DEVICES_REVOKE, { id: deviceId })
    await loadDevices()
  }

  // ==================== 入场签发密钥轮换（ADR 0033 D4） ====================

  /**
   * 轮换设备入场签发密钥（操作员手动触发）
   *
   * 语义要点（真源在插件 `pairing::keys` 的密钥环，宿主不参与）：
   * - 生成新一代密钥并激活，**上一代在宽限期内继续可验签**（宽限期 = 最长 token
   *   TTL = 7 天），故**不会**立刻踢掉在线设备；
   * - **不撤销既有 token**——撤销是撤销域（`session.devices.revoke`）的职责；
   * - 超出宽限期的旧 token 自然验不过，届时相关设备需重新配对。
   */
  async function rotateSigningKey(): Promise<RotateKeyResult> {
    const result = (await invokeCommand(context, COMMANDS.SESSION_AUTH_ROTATE_KEY, {})) as
      | RotateKeyResult
      | undefined
    if (!result?.rotated || !result.kid) {
      // 不静默当成功：缺 rotated / kid 就是没轮换成，调用方必须能看到
      throw new Error('key rotation returned no generation')
    }
    return result
  }

  // ==================== 认证中心就位状态（ADR 0031 欠账 / 票 08 §8.1） ====================

  /**
   * 读本插件作为认证中心的**就位状态**
   *
   * `registered: false` ⇒ 宿主 fail-closed 生效，**所有入站连接被拒**
   * （`deny_kind=no_center`）。此时本插件界面照常可用（配对码能生成、页面无异常），
   * 所以没有这个信号的话，用户只会看到「配对成功但手机连不上」而无从判断原因。
   *
   * 读失败**不**当作 `registered: false`：那会把「读不到状态」误报成「中心没就位」，
   * 两种情况的正确动作完全不同（前者是宿主/通信问题，后者是重建插件产物）。
   * 故此处抛错，调用方按「状态未知」呈现而不是按「未就位」呈现。
   */
  async function loadAuthCenterStatus(): Promise<AuthCenterStatus> {
    const status = (await invokeCommand(context, COMMANDS.SESSION_AUTH_CENTER_STATUS, {})) as
      | AuthCenterStatus
      | undefined
    if (!status || typeof status.registered !== 'boolean') {
      throw new Error('auth center status unavailable')
    }
    return status
  }

  // ==================== 宿主事件订阅 ====================

  /**
   * 订阅后端事件（一次性注册，deactivate 时统一释放）：
   * - device:connected → 记在线指纹 + 刷新配对列表 + 清掉已使用的配对码
   * - device:disconnected → 摘掉在线指纹
   * - pairing-code-generated → 移动端请求配对时后端生成的码，直接展示 + 提示
   * - qr-token-consumed → 自动重新生成二维码（连接成功提示由宿主全局通知负责）
   */
  function subscribeHostEvents(onPairingRequest?: (code: string) => void): void {
    disposables.push(
      context.events.on('device:connected', (payload: DeviceEventPayload) => {
        const fp = payload?.fingerprint
        if (fp) {
          onlineFingerprints.value = new Set([...onlineFingerprints.value, fp])
        }
        void loadDevices()
        if (pairingCode.value) {
          void clearCode()
        }
      }),
      context.events.on('device:disconnected', (payload: DeviceEventPayload) => {
        const fp = payload?.fingerprint
        if (!fp) return
        const next = new Set(onlineFingerprints.value)
        next.delete(fp)
        onlineFingerprints.value = next
      }),
      context.events.on('pairing-code-generated', (payload: PairingCodeEventPayload) => {
        if (!payload?.code) return
        pairingCode.value = {
          code: payload.code,
          expires_in: payload.expires_in,
          created_at: new Date().toISOString(),
        }
        remainingSeconds.value = payload.expires_in
        startCodeCountdown()
        onPairingRequest?.(payload.code)
      }),
      context.events.on('qr-token-consumed', () => {
        void generateQr()
      }),
    )
  }

  /** 释放事件订阅与倒计时（deactivate 时调用，避免插件停用后仍持有定时器） */
  function dispose(): void {
    stopCodeCountdown()
    stopQrCountdown()
    for (const d of disposables.splice(0)) {
      d.dispose()
    }
  }

  return {
    // 配对码
    pairingCode: pairingCode as Ref<PairingCodeInfo | null>,
    remainingSeconds,
    isGenerating,
    loadNetwork,
    selectHost,
    generateCode,
    restoreCode,
    clearCode,
    // QR
    qrData: qrData as Ref<QrConnectionInfo | null>,
    qrRemainingSeconds,
    isQrLoading,
    qrWanError: qrWanError as Ref<PairingPayloadErrorReason | null>,
    qrPeerError,
    qrRelayError,
    qrWanDisabled,
    hasQr: hasQr as ComputedRef<boolean>,
    hasWanQr,
    generateQr,
    restoreQr,
    clearQr,
    qrPayload,
    qrPairUri,
    // 设备
    devices: devices as Ref<PairedDeviceInfo[]>,
    isLoading,
    onlineDevices: onlineDevices as ComputedRef<PairedDeviceInfo[]>,
    offlineDevices: offlineDevices as ComputedRef<PairedDeviceInfo[]>,
    loadDevices,
    removeDevice,
    rotateSigningKey,
    loadAuthCenterStatus,
    // 网络
    port,
    addresses,
    selectedHost: selectedHost as Ref<string | null>,
    ipOptions: ipOptions as ComputedRef<{ value: string; label: string }[]>,
    // 生命周期
    subscribeHostEvents,
    dispose,
  }
}

export type DeviceCenter = ReturnType<typeof useDeviceCenter>
