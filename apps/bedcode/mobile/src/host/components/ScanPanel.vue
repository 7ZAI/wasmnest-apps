<template>
  <div class="h-full w-full flex flex-col pt-2" style="background: var(--mobile-bg-primary)">
    <!-- 相机预览（扫描整合进连接页：取景器占满内容区，停止扫描由父页「二维码连接」按钮切换） -->
    <div
      class="relative flex-1 min-h-[52vh] rounded-[var(--bc-radius-card)] overflow-hidden"
      style="background: #000"
      data-testid="mobile-scan-panel"
    >
      <!-- 相机流由本面板自管（useCameraStream），帧循环 / 解码策略见 ../scan/ -->
      <div ref="readerRef" class="qr-reader w-full h-full">
        <video ref="videoRef" class="qr-video" playsinline muted autoplay></video>
      </div>

      <!-- 取景器遮罩 + 定位框（框外压暗，框内透明） -->
      <template v-if="!errorMessage">
        <!-- 四块压暗遮罩：中间留出取景框（尺寸随预览可见区自适应，与解码区域同一中心） -->
        <div class="absolute inset-0 pointer-events-none">
          <div
            class="absolute top-0 left-0 right-0"
            :style="{
              height: `max(0px, calc(50% - ${frameSize / 2}px))`,
              background: 'rgba(0, 0, 0, 0.6)',
            }"
          ></div>
          <div
            class="absolute bottom-0 left-0 right-0"
            :style="{
              height: `max(0px, calc(50% - ${frameSize / 2}px))`,
              background: 'rgba(0, 0, 0, 0.6)',
            }"
          ></div>
          <div
            class="absolute left-0"
            :style="{
              top: `calc(50% - ${frameSize / 2}px)`,
              bottom: `calc(50% - ${frameSize / 2}px)`,
              width: `max(0px, calc(50% - ${frameSize / 2}px))`,
              background: 'rgba(0, 0, 0, 0.6)',
            }"
          ></div>
          <div
            class="absolute right-0"
            :style="{
              top: `calc(50% - ${frameSize / 2}px)`,
              bottom: `calc(50% - ${frameSize / 2}px)`,
              width: `max(0px, calc(50% - ${frameSize / 2}px))`,
              background: 'rgba(0, 0, 0, 0.6)',
            }"
          ></div>
        </div>

        <!-- 定位框 + 扫描线 + 提示文案（框下紧贴，消除大段留白） -->
        <div class="absolute inset-0 pointer-events-none flex flex-col items-center justify-center">
          <div class="relative" :style="{ width: `${frameSize}px`, height: `${frameSize}px` }">
            <div
              class="absolute -top-1 -left-1 w-8 h-8 rounded-tl-lg"
              style="
                border-top: 4px solid var(--mobile-accent);
                border-left: 4px solid var(--mobile-accent);
              "
            ></div>
            <div
              class="absolute -top-1 -right-1 w-8 h-8 rounded-tr-lg"
              style="
                border-top: 4px solid var(--mobile-accent);
                border-right: 4px solid var(--mobile-accent);
              "
            ></div>
            <div
              class="absolute -bottom-1 -left-1 w-8 h-8 rounded-bl-lg"
              style="
                border-bottom: 4px solid var(--mobile-accent);
                border-left: 4px solid var(--mobile-accent);
              "
            ></div>
            <div
              class="absolute -bottom-1 -right-1 w-8 h-8 rounded-br-lg"
              style="
                border-bottom: 4px solid var(--mobile-accent);
                border-right: 4px solid var(--mobile-accent);
              "
            ></div>
            <!-- 扫描线动画（2s 循环） -->
            <div class="scan-line"></div>
          </div>
          <!-- 提示区固定高度：久扫不出时第二行出现，取景框不随文字出现而跳动 -->
          <div class="mt-10 h-10 flex flex-col items-center gap-1">
            <p class="text-[var(--font-size-base)]" style="color: var(--mobile-text-secondary)">
              {{ t('hub.scanHint') }}
            </p>
            <!-- 非阻断提示：相机常驻扫描，连续 10s 无结果才出现（见 ../scan/scanHint） -->
            <p
              v-if="hintVisible"
              class="text-[var(--font-size-sm)] text-center px-6"
              style="color: var(--mobile-text-muted)"
              data-testid="mobile-scan-slow-hint"
            >
              {{ t('hub.scanHintSlow') }}
            </p>
          </div>
        </div>
      </template>

      <!-- 底部工具栏：手电筒 / 相册（等宽分布，不遮挡取景器） -->
      <div
        v-if="!errorMessage"
        class="absolute bottom-0 inset-x-0 pb-3 pt-10 flex justify-around pointer-events-none"
        style="background: linear-gradient(to top, rgba(0, 0, 0, 0.55), transparent)"
      >
        <button
          class="toolbar-btn pointer-events-auto"
          :class="{ active: torchOn }"
          :disabled="torchUnsupported"
          :title="t('hub.scanTorch')"
          data-testid="mobile-scan-torch"
          @click="toggleTorch"
        >
          <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="1.75"
              d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z"
            />
          </svg>
          <span class="text-[var(--font-size-xs)] mt-1">{{ t('hub.scanTorch') }}</span>
        </button>
        <button
          class="toolbar-btn pointer-events-auto"
          :title="t('hub.scanAlbum')"
          data-testid="mobile-scan-album"
          @click="triggerAlbumPicker"
        >
          <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="1.75"
              d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
            />
          </svg>
          <span class="text-[var(--font-size-xs)] mt-1">{{ t('hub.scanAlbum') }}</span>
        </button>
      </div>

      <!-- 隐藏的相册文件选择器 -->
      <input
        ref="albumInputRef"
        type="file"
        accept="image/*"
        class="hidden"
        @change="handleAlbumFile"
      />

      <!-- 相册解码的挂载点：html5-qrcode 的 scanFile 需要元素 id（与相机面完全隔离） -->
      <div :id="albumScannerId" class="hidden"></div>

      <!-- Error state（相机不可用 / 二维码无效 / 相册无二维码） -->
      <div
        v-if="errorMessage"
        class="absolute inset-0 flex flex-col items-center justify-center px-8"
        style="background: var(--mobile-overlay-heavy)"
      >
        <svg
          class="w-12 h-12 mb-4"
          style="color: var(--mobile-chip-red)"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z"
          />
        </svg>
        <!-- 失败标题用正文色：语义色只给图标（状态标记），整句标红在暗背景上读不动，
             也会把「相机权限没开」这类可修复提示说得像崩溃 -->
        <p
          class="text-[var(--font-size-lg)] mb-2 text-center"
          style="color: var(--mobile-text-primary)"
        >
          {{ t('hub.scanFailedTitle') }}
        </p>
        <p
          class="text-[var(--font-size-base)] text-center mb-2"
          style="color: var(--mobile-text-secondary)"
        >
          {{ errorMessage }}
        </p>
        <!-- 相机权限降级提示：引导去系统设置授权 -->
        <p
          v-if="isCameraError"
          class="text-[var(--font-size-sm)] text-center mb-6"
          style="color: var(--mobile-text-muted)"
        >
          {{ t('hub.scanCameraPermissionHint') }}
        </p>
        <!-- 出口只有两个：返回是中性，重试是唯一主操作（实底 accent） -->
        <div class="flex gap-3">
          <button
            class="px-4 py-2.5 text-[var(--font-size-base)] font-medium transition-colors active:opacity-80"
            style="
              border-radius: var(--bc-radius-control);
              background: var(--mobile-group-bg);
              border: 1px solid var(--mobile-group-border);
              color: var(--mobile-text-secondary);
            "
            @click="$emit('close')"
          >
            {{ t('hub.scanBack') }}
          </button>
          <button
            class="px-4 py-2.5 text-[var(--font-size-base)] font-medium transition-colors active:opacity-80"
            style="
              border-radius: var(--bc-radius-control);
              background: var(--mobile-accent);
              border: 1px solid var(--mobile-accent);
              color: var(--mobile-text-on-accent);
            "
            @click="retry"
          >
            {{ t('hub.scanRescan') }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 二维码扫描面板（自旧宿主 `src/components/ScanPanel.vue` 迁入插件）
 *
 * 行为对齐（与旧实现同口径）：
 * - 相机（后置优先）常驻扫描；识别到**合法**载荷即停扫并 emit `scan-result`
 * - 无码 / 无效码不打断相机，只在面板内给错误态；错误原因区分「无效 / 信息不完整 / 相机不可用」
 * - 相册识别（html5-qrcode `scanFile`）：未识别 → toast 提示且保留相机扫描
 * - 手电筒（torch）经 `applyConstraints`；设备不支持 → 禁用按钮 + toast
 *
 * 2026-11-11 解码面重做（票 `bedcode-scan-decoder`）：相机循环从 html5-qrcode 剥出来，
 * 见 `../scan/`——每帧按 `decodeStrategy` 的序列多档解码（原生 BarcodeDetector 优先，
 * ZXing 全尺寸 / 0.66× / 0.45× / 长期未命中时 ROI 放大），单帧 60ms 预算、慢帧降帧率。
 * 旧实现只解一次「解码区域 CSS 尺寸」的全尺寸图，v2 载荷（85~93 模块）在假 finder
 * 图案下整帧丢弃且回调静默 = 用户眼里「毫无反应」。
 * 相册路径**保留** html5-qrcode（它已处理缩图与多解码器轮换），依赖不删不换。
 *
 * 与旧实现的差异（有意）：
 * - 载荷解析改走本域纯函数 `../qr`（`parseQrText`，含单测），不再就地 `JSON.parse`
 * - 久扫不出（10s）在取景框下给一行非阻断提示（`hub.scanHintSlow`），命中即消失
 * - **未迁**旧面板的「我的二维码」信息弹窗（展示本机平台 + 默认端口；插件侧暂无平台投影），
 *   与旧 `QrScanner` 的同名遗留项一致，待宿主提供平台投影后补
 *
 * 安全：**不解码内容原文**（二维码含 token，C4 凭据零过境）——只记解析结论。
 */
import { onMounted, onUnmounted, ref } from 'vue'
import { Html5Qrcode } from 'html5-qrcode'
import { useHostPage } from '../useHostPage'
import { parseQrText, type QrPayload } from '../qr'
import { scanFrameSize } from '../scanViewport'
import { useCameraStream } from '@qr-scanner/useCameraStream'
import { useQrScanLoop } from '@qr-scanner/useQrScanLoop'
import {
  createScanHintState,
  noteScanHit,
  startScanHint,
  suppressScanHint,
  tickScanHint,
  type ScanHintState,
} from '@qr-scanner/scanHint'

const emit = defineEmits<{
  close: []
  /** 识别到有效二维码：停止扫描并把解析结果交给父页（父页展示「扫描结果」卡片并发起连接） */
  'scan-result': [data: QrPayload]
}>()

const ctrl = useHostPage()
const t = ctrl.t
const logger = ctrl.logger
const toast = ctrl.toast

/** 每个实例一个容器 id（html5-qrcode 按 id 找挂载点；同屏只应有一个扫描面板） */
let instanceSeq = 0
const albumScannerId = `hub-qr-album-${++instanceSeq}`

const readerRef = ref<HTMLElement | null>(null)
const videoRef = ref<HTMLVideoElement | null>(null)
const albumInputRef = ref<HTMLInputElement | null>(null)
/** 错误槽位（i18n key，渲染一律 t()）；空串 = 无错误 */
const errorMessage = ref('')
const isCameraError = ref(false)

/** 取景框边长（CSS px）：相机就绪后按预览可见区测量，见 `../scanViewport` */
const frameSize = ref(scanFrameSize(0, 0, 0))

/** 久扫不出提示（连续 10s 无解码结果）；纯展示，不停相机、不改错误态 */
const hintVisible = ref(false)
let hintState: ScanHintState = createScanHintState()

// 手电筒状态（部分设备不支持，启动失败时禁用按钮）
const torchOn = ref(false)
const torchUnsupported = ref(false)

/** 相册解码专用实例（扫描相机流已不从 html5-qrcode 走） */
let albumQr: Html5Qrcode | null = null
/** 组件已卸载：异步起流 / 起循环返回后不得再挂资源 */
let disposed = false

const camera = useCameraStream({
  logger,
  onError: (kind) => {
    logger.warn(`[host] qr camera error: kind=${kind}`)
    suppressScanHint(hintState)
    hintVisible.value = false
    isCameraError.value = true
    errorMessage.value = 'hub.scanCameraFailed'
  },
})

const loop = useQrScanLoop({
  logger,
  onResult: (text) => handleDecoded(text),
  onMiss: () => {
    // 提示状态只在可见性变化时写 ref，避免 10fps 的响应式抖动
    const visible = tickScanHint(hintState, Date.now())
    if (visible !== hintVisible.value) hintVisible.value = visible
  },
})

/** 相机 / 相册识别到原文：停扫 → 解析 → 交给父页（无效载荷进错误态） */
function handleDecoded(text: string): void {
  loop.stop()
  camera.stop()
  noteScanHit(hintState)
  hintVisible.value = false

  // 相册扫码完成后复位 input，允许再次选择同一张图
  if (albumInputRef.value) {
    albumInputRef.value.value = ''
  }

  const result = parseQrText(text)
  if (!result.ok) {
    // 不落二维码原文（可能含 token）：只记结论
    logger.warn(`[host] qr payload rejected: reason=${result.reason}`)
    errorMessage.value = result.reason === 'malformed' ? 'hub.scanInvalid' : 'hub.scanInvalidData'
    return
  }

  emit('scan-result', result.payload)
}

async function startScanner(): Promise<void> {
  const video = videoRef.value
  if (!video || disposed) return

  errorMessage.value = ''
  isCameraError.value = false
  torchUnsupported.value = false
  torchOn.value = false
  hintState = startScanHint(createScanHintState(), Date.now())
  hintVisible.value = false

  const ok = await camera.attach(video)
  if (!ok || disposed) return
  measureFrame()
  await loop.start(video)
}

function retry(): void {
  void startScanner()
}

/** 底部工具栏高度预留（CSS px）：手电筒 / 相册按钮压在最下沿，取景框与提示文案要让开 */
const SCAN_TOOLBAR_RESERVE = 96

/**
 * 按预览可见区重算取景框（相机就绪后才能知道 video 的 CSS 尺寸）。
 *
 * 取景框只是给用户的对位提示，解码覆盖整个预览；但用户会把码卡进框里，
 * 框越大 = 二维码在相机画面里占的像素越多 = 每模块分辨率越高。
 */
function measureFrame(): void {
  const reader = readerRef.value
  const video = videoRef.value
  if (!reader || !video) return
  const usableHeight = Math.max(0, reader.clientHeight - SCAN_TOOLBAR_RESERVE)
  frameSize.value = scanFrameSize(video.clientWidth, video.clientHeight, usableHeight)
}

// ==================== 工具栏：手电筒 ====================

/** 切换手电筒：不支持（能力缺失 / 应用约束失败）时禁用按钮并 toast */
async function toggleTorch(): Promise<void> {
  if (torchUnsupported.value) return
  const next = !torchOn.value
  try {
    const applied = await camera.setTorch(next)
    if (!applied) throw new Error('torch unsupported')
    torchOn.value = next
  } catch (e) {
    logger.warn(`[host] qr torch unsupported: ${e instanceof Error ? e.message : e}`)
    torchUnsupported.value = true
    toast.showToast(t('hub.scanTorchUnsupported'), 'warning')
  }
}

// ==================== 工具栏：相册 ====================

/** 打开相册文件选择器 */
function triggerAlbumPicker(): void {
  albumInputRef.value?.click()
}

/** 取（或建）相册解码实例；挂载点是与相机面隔离的隐藏 div */
function albumScanner(): Html5Qrcode {
  if (!albumQr) albumQr = new Html5Qrcode(albumScannerId)
  return albumQr
}

/** 从相册图片中识别二维码（复用 handleDecoded 的成功路径；
    未识别时 toast 提示且不打断相机扫描，避免误报错误态） */
async function handleAlbumFile(e: Event): Promise<void> {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return

  try {
    // showImage=false：不把所选的图贴进面板（扫描器只借它的缩图 + 多解码器轮换）
    const decoded = await albumScanner().scanFile(file, false)
    if (decoded) {
      handleDecoded(decoded)
    } else {
      toast.showToast(t('hub.scanAlbumNoQr'), 'warning')
    }
  } catch (e) {
    // scanFile 对非二维码图片抛错，统一按「未识别」处理
    logger.warn(`[host] qr album scan failed: ${e instanceof Error ? e.message : e}`)
    toast.showToast(t('hub.scanAlbumNoQr'), 'warning')
  } finally {
    input.value = ''
  }
}

onMounted(() => {
  void startScanner()
})

onUnmounted(() => {
  disposed = true
  loop.stop()
  // 相机流只在面板存活期间持有：停轨 + 解绑，不留常亮摄像头
  camera.dispose()
  suppressScanHint(hintState)
  try {
    albumQr?.clear()
  } catch {
    // 清理失败无补救动作：宿主元素随组件卸载
  }
  albumQr = null
})
</script>

<style scoped>
/* 预览容器：video 用 cover 铺满（取景框与解码区域都以中心为基准，不出现错位裁切） */
.qr-reader {
  position: relative;
  width: 100%;
  height: 100%;
  background: #000;
}

.qr-video {
  display: block;
  width: 100%;
  height: 100%;
  /* cover：画面填满容器、中心对齐；解码用的是完整视频帧，中心区域一定在解码范围内 */
  object-fit: cover;
}

/* 扫描线动画：取景框内自上而下循环（2s） */
.scan-line {
  position: absolute;
  left: 0.75rem;
  right: 0.75rem;
  top: 0.75rem;
  height: 2px;
  border-radius: 1px;
  background: linear-gradient(90deg, transparent, var(--mobile-accent), transparent);
  box-shadow: 0 0 10px color-mix(in srgb, var(--mobile-accent) 70%, transparent);
  animation: scan-line-move 2s ease-in-out infinite;
}

@keyframes scan-line-move {
  0%,
  100% {
    top: 0.75rem;
  }
  50% {
    top: calc(100% - 0.875rem);
  }
}

/* 底部工具栏按钮：44px 触控区 + 图标 + 标签。
   相机预览场景与主题无关（深浅色下都需在暗背景上可读），文字固定近白而非 theme token */
.toolbar-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.125rem;
  min-width: 4rem;
  min-height: 2.75rem;
  padding: 0.375rem 0.75rem;
  border-radius: var(--bc-radius-control);
  border: none;
  background: transparent;
  color: rgba(255, 255, 255, 0.85);
  font-size: var(--font-size-sm);
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.toolbar-btn:active {
  background: rgba(255, 255, 255, 0.15);
}

.toolbar-btn:disabled {
  opacity: 0.4;
}

.toolbar-btn.active {
  color: var(--mobile-accent);
}
</style>
