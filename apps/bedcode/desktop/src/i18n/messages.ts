/**
 * WasmNest 插件 i18n 消息类型（唯一 key 来源）
 *
 * zh-CN 与 en 两个语言文件都必须实现该类型：新增/遗漏 key 在编译期即报错，
 * 保证两份语言文件 key 永远同步（spec 票 13「`session.*` 命名空间前缀落定，
 * zh-CN / en 双文件同步」）。
 *
 * key 为各域相对键（session.* / pairing.* / task.* / appearance.* / server.* /
 * sidebar.* / linkCrypto.* / notFound.* / settings.*），注册时经插件 ID 前缀隔离为
 * `com.wasmnest.bedcode.session.*`（`context.i18n.t('session.x')` 自动补前缀）。
 * 用 type 别名而非 interface：TS 给类型别名隐式索引签名，使 MessageSchema
 * 可直接赋给 `Record<string, unknown>`（registerMessages 入参）。
 */

export type MessageSchema = {
  // ==================== 侧边栏 ====================
  'session.sidebar.title': string

  // ==================== 页签与分组 ====================
  'session.tab.configs': string
  'session.tab.running': string
  'session.section.configs': string
  'session.section.running': string

  // ==================== 空态 ====================
  'session.empty.noConfig': string
  'session.empty.noConfigHint': string
  'session.empty.noSessions': string
  'session.empty.noSessionsHint': string

  // ==================== 按钮 ====================
  'session.button.refresh': string
  'session.button.start': string
  'session.button.stop': string
  'session.button.delete': string
  'session.button.cancel': string
  'session.button.save': string
  'session.button.create': string
  'session.button.edit': string
  'session.button.browse': string

  // ==================== 状态文案 ====================
  'session.status.starting': string
  'session.status.running': string
  'session.status.asking': string
  'session.status.error': string
  'session.status.stopped': string
  'session.status.unknown': string

  // ==================== 运行时长 ====================
  'session.time.secondsAgo': string
  'session.time.minutesSecondsAgo': string
  'session.time.hoursMinutesAgo': string

  // ==================== 终端窗口（视图壳票 03a 迁入，本体在插件） ====================
  'session.terminal.view': string
  'session.terminal.restart': string
  'session.terminal.opening': string
  'session.terminal.openFailed': string
  'session.terminal.rendererDesktop': string
  'session.terminal.rendererMobile': string
  // 终端窗口视图（票 03a，manifest/注册元数据 title）
  'session.terminal.windowTitle': string
  // 壳（票 03a 自宿主 desktop.terminal.* 迁入）
  'session.terminal.defaultName': string
  'session.terminal.settings': string
  'session.terminal.theme': string
  'session.terminal.fontSize': string
  'session.terminal.letterSpacing': string
  'session.terminal.clearScreen': string
  'session.terminal.refreshFormat': string
  'session.terminal.minimize': string
  'session.terminal.maximize': string
  'session.terminal.close': string
  'session.terminal.loadingSession': string
  'session.terminal.scrollToBottom': string
  'session.terminal.uptime': string
  'session.terminal.stopped': string
  'session.terminal.stopFailed': string
  'session.terminal.bgImage': string
  'session.terminal.bgImageSelect': string
  'session.terminal.bgImageRemove': string
  'session.terminal.bgImageOpacity': string
  'session.terminal.bgImageSetFailed': string
  'session.terminal.copySelection': string
  'session.terminal.selectAll': string
  'session.terminal.selectionCopied': string
  'session.terminal.selectionCopyFailed': string
  'session.terminal.rendererOverrideTitle': string
  'session.terminal.rendererOverrideBody': string
  'session.terminal.rendererOverrideCancel': string
  'session.terminal.rendererOverrideConfirm': string
  'session.terminal.voiceInput': string
  'session.terminal.voiceRecording': string
  'session.terminal.voicePreparing': string
  'session.terminal.voiceTranscribing': string
  'session.terminal.voiceInsertFailed': string
  'session.terminal.voiceDraftTitle': string
  'session.terminal.voiceDraftHint': string
  'session.terminal.voiceDraftInsert': string
  'session.terminal.voiceDraftDiscard': string
  'session.terminal.voiceDraftFailed': string
  'session.terminal.voiceDraftEmpty': string
  'session.terminal.voiceLive': string
  'session.terminal.voiceListening': string
  'session.terminal.voiceStop': string

  // ==================== 操作中遮罩 ====================
  'session.operating.starting': string
  'session.operating.stopping': string
  'session.operating.restarting': string
  'session.operating.stoppingAndDeleting': string
  'session.operating.processing': string

  // ==================== 确认弹窗 ====================
  'session.confirm.stopTitle': string
  'session.confirm.stopMsg': string
  'session.confirm.deleteSessionTitle': string
  'session.confirm.deleteRunningMsg': string
  'session.confirm.stopAndDelete': string
  'session.confirm.deleteConfigTitle': string
  'session.confirm.deleteConfigMsg': string

  // ==================== 结果提示 ====================
  'session.toast.started': string
  'session.toast.stopped': string
  'session.toast.restarted': string
  'session.toast.deleted': string
  'session.toast.configDeleted': string
  'session.toast.configUpdated': string
  'session.toast.configCreated': string
  'session.toast.listRefreshed': string

  // ==================== 错误提示 ====================
  'session.error.loadFailed': string
  'session.error.startFailed': string
  'session.error.stopFailed': string
  'session.error.restartFailed': string
  'session.error.deleteFailed': string
  'session.error.saveFailed': string
  'session.error.notRunning': string
  // 票 02（ADR 0030 决定 6）：业务码文案骨架——code = 注册后完整 key
  // `<plugin_id>.session.error.sessionNotFound`；宿主对插件码只透传不解释，
  // 前端消费层以裸 key 回退查找（业务码与文案 key 零映射层）
  'session.error.sessionNotFound': string

  // ==================== 配置表单 ====================
  'session.form.title.new': string
  'session.form.title.edit': string
  'session.form.name': string
  'session.form.namePlaceholder': string
  'session.form.nameRequired': string
  'session.form.environment': string
  'session.form.wslDistro': string
  'session.form.wslDistroPlaceholder': string
  'session.form.wslInitializing': string
  'session.form.wslNotDetected': string
  'session.form.wslDetectFailed': string
  'session.form.workingDir': string
  'session.form.workingDirRequired': string
  'session.form.command': string
  'session.form.commandRequired': string
  'session.form.commandPlaceholder': string
  'session.form.commandHelp': string
  'session.form.customCommand': string
  'session.form.commandPreset.claude': string
  'session.form.commandPreset.codex': string
  'session.form.commandPreset.pi': string
  'session.form.commandPreset.opencode': string
  'session.form.commandPreset.custom': string
  'session.form.windowsNative': string
  'session.form.linuxNative': string

  // ==================== 设备与配对域（票 14，`pairing.` 命名空间） ====================
  // 文案来源：宿主 `desktop.device.*` / `desktop.sidebar.*` / `settings.pairing.*`
  // 与 `common.*`（逐字复制，保证界面不变），注册时经插件 ID 前缀隔离。

  /** 侧边栏：设备与配对目录项 */
  'pairing.sidebar.title': string
  /** 侧边栏：连接历史目录项 */
  'pairing.history.sidebar.title': string
  /** 设置页贡献分组标题（宿主按 `${pluginId}.${titleKey}` 解析） */
  'pairing.settings.title': string

  // ==================== 网络信息条 ====================
  'pairing.network.title': string
  'pairing.network.ipv4Address': string
  'pairing.network.websocketPort': string
  'pairing.network.noIpv4': string
  'pairing.network.notSelected': string

  // ==================== 页签 ====================
  'pairing.tab.pairing': string
  'pairing.tab.devices': string

  // ==================== 配对码卡 ====================
  'pairing.code.title': string
  'pairing.code.generate': string
  'pairing.code.hint': string
  'pairing.code.placeholder': string
  'pairing.code.request': string
  'pairing.code.generateFailed': string
  'pairing.code.generateFailedNoCode': string

  // ==================== QR 卡 ====================
  'pairing.qr.title': string
  'pairing.qr.tabLan': string
  'pairing.qr.tabWan': string
  'pairing.qr.generate': string
  'pairing.qr.generateWan': string
  'pairing.qr.generateFailed': string
  'pairing.qr.hint': string
  'pairing.qr.singleUse': string
  'pairing.qr.placeholder': string
  'pairing.qr.errorPeerIncomplete': string
  'pairing.qr.errorPeerAddressInvalid': string
  'pairing.qr.copyLink': string
  'pairing.qr.copyLinkDone': string
  'pairing.qr.copyLinkFailed': string
  'pairing.qr.relayDegraded': string
  'pairing.qr.wanDisabled': string

  // ==================== 隧道状态栏（T07） ====================
  'pairing.tunnel.title': string
  'pairing.tunnel.direct': string
  'pairing.tunnel.relay': string
  'pairing.tunnel.ready': string
  'pairing.tunnel.lanUnreachable': string
  'pairing.tunnel.relayUnavailable': string
  'pairing.tunnel.wanOff': string
  'pairing.tunnel.offline': string
  'pairing.tunnel.unavailable': string
  'pairing.tunnel.encryption': string
  'pairing.tunnel.encryptionHint': string
  'pairing.tunnel.onlyLan': string
  'pairing.tunnel.relayCache': string
  'pairing.tunnel.relayCenterUnavailable': string
  'pairing.tunnel.wanPolicyUnreadable': string

  // ==================== 设备列表 ====================
  'pairing.device.sectionOnline': string
  'pairing.device.sectionOffline': string
  'pairing.device.connected': string
  'pairing.device.offline': string
  'pairing.device.pairedAt': string
  'pairing.device.lastSeen': string
  'pairing.device.connectCount': string
  'pairing.device.historyView': string
  'pairing.device.confirmRemove': string
  'pairing.device.confirmRemoveMsg': string
  'pairing.device.removed': string

  // ==================== 入场签发密钥轮换（ADR 0033 D4） ====================
  'pairing.key.sectionTitle': string
  'pairing.key.description': string
  'pairing.key.rotate': string
  'pairing.key.confirmTitle': string
  'pairing.key.confirmMsg': string
  'pairing.key.rotated': string
  'pairing.key.rotatedTo': string
  'pairing.key.error': string

  // ==================== 认证中心就位状态（ADR 0031 欠账 / 票 08 §8.1） ====================
  'pairing.center.notReadyTitle': string
  'pairing.center.notReadyDesc': string
  'pairing.center.rebuildHint': string
  'pairing.center.statusUnknown': string

  // ==================== 连接历史 ====================
  'pairing.history.title': string
  'pairing.history.back': string
  'pairing.history.empty': string
  'pairing.history.clear': string
  'pairing.history.cleared': string
  'pairing.history.clearConfirm': string
  'pairing.history.loadFailed': string
  'pairing.history.statistics': string
  'pairing.history.method.pairingCode': string
  'pairing.history.method.qr': string
  'pairing.history.method.biometric': string
  'pairing.history.method.jwt': string
  'pairing.history.method.unknown': string
  'pairing.history.result.success': string
  'pairing.history.result.failed': string

  // ==================== 设置分组（配对码 / QR 有效期） ====================
  'pairing.settings.qrValidity': string
  'pairing.settings.qrValidityDesc': string
  'pairing.settings.pairingCodeTtl': string
  'pairing.settings.pairingCodeTtlDesc': string
  'pairing.settings.saved': string
  'pairing.settings.saveFailed': string

  // ==================== 通用（宿主 common.* 副本，逐字一致） ====================
  'pairing.button.refresh': string
  'pairing.button.cancel': string
  'pairing.button.remove': string
  'pairing.button.clear': string
  'pairing.time.seconds': string
  'pairing.empty.noData': string
  'pairing.status.unknown': string
  'pairing.status.loading': string

  // ==================== 结果提示与错误 ====================
  'pairing.toast.listRefreshed': string
  'pairing.error.loadFailed': string
  'pairing.error.qrFailed': string
  'pairing.error.revokeFailed': string

  // ==================== 任务域（票 17，`task.` 命名空间） ====================
  // 文案来源：`com.wasmnest.auto-task` 插件扁平 key 全部加 `task.` 前缀后并入
  // （spec D6：插件侧扁平 key 必须先加命名空间前缀，否则同注册表后写覆盖）。

  // ==================== 自动任务弹窗 ====================
  'task.title': string
  'task.idle': string
  'task.inProgress': string
  'task.asking': string
  'task.retrying': string
  'task.completed': string
  'task.interrupted': string
  'task.pending': string
  'task.autoExecute': string
  'task.autoExecuteHint': string
  'task.autoAnswer': string
  'task.autoAnswerHint': string
  'task.inputPlaceholder': string
  'task.add': string
  'task.clearQueue': string
  'task.confirm': string
  'task.datepickerNow': string
  'task.close': string
  'task.loading': string
  'task.emptyQueue': string
  'task.emptyHint': string
  'task.noSession': string
  'task.moveUp': string
  'task.moveDown': string
  'task.edit': string
  'task.save': string
  'task.cancel': string
  'task.delete': string
  'task.clearConfirm': string
  'task.loadFailed': string
  'task.addFailed': string
  'task.removeFailed': string
  'task.cancelTask': string
  'task.cancelTaskFailed': string
  'task.activeTask': string
  'task.clearFailed': string
  'task.updateFailed': string
  'task.reorderFailed': string
  'task.modeFailed': string
  'task.sessionFlagFailed': string
  // ==================== 任务历史视图 ====================
  'task.historyTitle': string
  'task.queueTitle': string
  'task.emptyHistory': string
  'task.emptyHistoryHint': string
  // ==================== Tab 视图 ====================
  'task.tabsCurrent': string
  'task.tabsRecords': string
  'task.tabsScheduled': string
  'task.tabsStats': string
  // ==================== 当前任务 Tab ====================
  'task.currentTaskTitle': string
  'task.executingTaskTitle': string
  'task.queueCount': string
  'task.createTaskTitle': string
  'task.createTaskSession': string
  'task.createTaskProject': string
  'task.createTaskAgent': string
  'task.projectPlaceholder': string
  'task.agentPlaceholder': string
  'task.saveAsPresetOption': string
  'task.saveAsPresetTarget': string
  'task.waitingRunHint': string
  'task.waitingRun': string
  'task.pendingTargetsTitle': string
  'task.presetTargetProject': string
  'task.presetTargetAgent': string
  'task.presetTargetHint': string
  'task.targetUnbound': string
  'task.createNewSessionOption': string
  'task.createTaskPromptPlaceholder': string
  'task.createTaskSubmit': string
  'task.createTaskFailed': string
  'task.noRunningSessions': string
  'task.noRunningSessionsHint': string
  'task.configQueueTitle': string
  'task.queueStart': string
  'task.queueStartHint': string
  'task.queueStartEmptyHint': string
  'task.queueAutoMode': string
  'task.queueAutoModeHint': string
  'task.queueStartFailed': string
  'task.queueAutoFailed': string
  'task.presetQueueLabel': string
  'task.presetQueueEmpty': string
  'task.presetQueueHint': string
  'task.agentNotAdapted': string
  // ==================== 预设任务 ====================
  'task.presetTitle': string
  'task.saveAsPreset': string
  'task.createTaskPresetHint': string
  'task.addToQueue': string
  'task.presetAddHint': string
  'task.createPresetFailed': string
  'task.addPresetFailed': string
  'task.deletePresetFailed': string
  // ==================== 任务记录筛选 ====================
  'task.filterStatus': string
  'task.filterAgent': string
  'task.filterSource': string
  'task.sourceUser': string
  'task.sourceQueue': string
  'task.sourceScheduled': string
  'task.filterSince': string
  'task.filterUntil': string
  'task.filterReset': string
  // ==================== 统计条 ====================
  'task.statsTitle': string
  'task.statsTotal': string
  'task.statsSuccessRate': string
  'task.statsAvgDuration': string
  'task.statsCompleted': string
  'task.statsTerminal': string
  'task.durationSeconds': string
  'task.durationMinutes': string
  'task.durationHours': string
  // ==================== 分页 ====================
  'task.paginationRange': string
  'task.paginationPrev': string
  'task.log.colTask': string
  'task.log.open': string
  'task.log.back': string
  'task.log.loading': string
  'task.log.loadFailed': string
  'task.log.noSession': string
  'task.log.notIndexed': string
  'task.log.notIndexedHint': string
  'task.log.scan': string
  'task.log.scanning': string
  'task.log.retry': string
  'task.log.scanFailed': string
  'task.log.scanAuthRequired': string
  'task.log.unreadable': string
  'task.log.resumeTip': string
  'task.log.resumeUnavailable': string
  'task.log.created': string
  'task.log.started': string
  'task.log.completed': string
  'task.paginationNext': string
  // ==================== 行内详情 ====================
  'task.detailAgent': string
  'task.detailSource': string
  'task.detailCreated': string
  'task.detailStarted': string
  'task.detailCompleted': string
  'task.detailWorkingDir': string
  'task.detailExitReason': string
  'task.detailDescription': string
  // ==================== 定时任务 ====================
  'task.scheduledSectionActive': string
  'task.scheduledSectionFinished': string
  'task.scheduledClearFinished': string
  'task.scheduledEmpty': string
  'task.scheduledEmptyHint': string
  'task.scheduledNew': string
  'task.scheduledName': string
  'task.scheduledConfig': string
  'task.scheduledConfigPlaceholder': string
  'task.scheduledProject': string
  'task.scheduledAgent': string
  'task.scheduledTarget': string
  'task.scheduledAutoStartHint': string
  'task.scheduledTriggerAt': string
  'task.scheduledUtcHint': string
  'task.scheduledPrompts': string
  'task.scheduledPromptPlaceholder': string
  'task.scheduledPromptsHint': string
  'task.scheduledCreate': string
  'task.scheduledCreateFailed': string
  'task.scheduledDeleteFailed': string
  'task.scheduledReset': string
  'task.scheduledResetFailed': string
  'task.scheduledResetHint': string
  'task.scheduledFormInvalid': string
  'task.scheduledStatusCreating': string
  'task.scheduledStatusExecuted': string
  'task.scheduledStatusFailed': string
  'task.scheduledStatusMissed': string
  'task.scheduledError': string

  // ==================== 全局通知（宿主 useGlobalNotifications 承接的设备上下线） ====================
  'session.notification.deviceConnected': string
  'session.notification.deviceDisconnected': string
  'session.notification.mobileDevice': string

  // ==================== 运行提醒（系统通知） ====================
  'task.notification.waitingTitle': string
  'task.notification.waitingBody': string
  'task.notification.completedTitle': string
  'task.notification.completedBody': string
  'task.notification.noDetail': string

  // ==================== 设置页「语音输入」分组 ====================
  'voice.settings.title': string
  'voice.settings.enable': string
  'voice.settings.hint': string
  'voice.settings.autoInsert': string
  'voice.settings.autoInsertHint': string
  'voice.settings.notRegistered': string
  'voice.settings.notRegisteredHint': string
  'voice.settings.saveFailed': string
  'voice.error.captureFailed': string
  'voice.error.disabled': string
  'voice.error.alreadyRecording': string
  'voice.error.notRecording': string
  'voice.error.invalidRequest': string
  'voice.error.capturePermission': string
  'voice.error.captureOpen': string
  'voice.error.captureStart': string
  'voice.error.captureRead': string
  'voice.error.captureTerminated': string
  'voice.error.invalidAudio': string
  'voice.error.truncated': string
  'voice.error.resultTimeout': string
  'voice.error.emptyResult': string
  'voice.error.jobFailed': string
  'voice.error.waitUnsupported': string
  'voice.error.runtimeUnavailable': string
  'voice.error.notReady': string
  'voice.error.serviceUnavailable': string
  'voice.error.emptyAudio': string
  'voice.error.tooLong': string
  'voice.error.failed': string
  'voice.error.kind.authFailed': string
  'voice.error.kind.rateLimited': string
  'voice.error.kind.network': string
  'voice.error.kind.providerError': string
  'voice.error.kind.protocolMismatch': string
  'voice.error.kind.notConfigured': string
  'voice.error.kind.clockUnavailable': string
  'voice.error.kind.captureNotRunning': string
  'voice.error.notRetryable': string
  'voice.error.replayUnavailable': string
  'voice.retryRecognition': string
  'voice.replayUnavailable': string
  'voice.draftConflict': string

  // ==================== 设置页「会话」分组（默认执行环境 / 默认启动命令） ====================
  // 槽位：宿主 `BUILTIN_SECTION_ORDERS.session`（400）退役后由本分组占据原位
  'settings.appUpdate.title': string

  'session.settings.title': string
  'session.settings.defaultEnvironment': string
  'session.settings.defaultCommand': string
  'session.settings.defaultPort': string
  'session.settings.portInvalid': string
  'session.settings.saved': string
  'session.settings.saveFailed': string

  // ==================== 设置页「外观」分组（主题色板归应用，设置归属修正 2026-10-19） ====================
  'appearance.settings.title': string
  'appearance.settings.hint': string
  'appearance.settings.saveFailed': string
  'appearance.palette': string
  'appearance.paletteWarm': string
  'appearance.paletteCool': string
  'appearance.paletteForest': string
  'appearance.paletteOcean': string
  'appearance.paletteSunset': string
  'appearance.paletteViolet': string

  // ==================== 设置页页头（app 自持；旧实现直取未注册的 `settings.title`） ====================
  'settings.title': string

  // ==================== 侧边栏（2026-10-27 自宿主 `desktop.sidebar.*` 迁入） ====================
  'sidebar.settings': string
  'sidebar.navigation': string
  'sidebar.serviceRunning': string
  'sidebar.serviceStopped': string
  'sidebar.serviceStarting': string
  'sidebar.collapse': string
  'sidebar.expand': string

  // ==================== 服务器管理（2026-10-27 自宿主 `desktop.server.*` 迁入） ====================
  'server.title': string
  'server.sectionStatus': string
  'server.sectionNetwork': string
  'server.port': string
  'server.portHint': string
  'server.surfaceHint': string
  'server.portSave': string
  'server.portSavedDelayed': string
  'server.localIp': string
  'server.status.running': string
  'server.status.stopped': string
  'server.status.starting': string
  'server.monitoring': string
  'server.uptime': string
  'server.connections': string
  'server.totalRequests': string
  'server.cpuUsage': string
  'server.memoryUsage': string
  'server.requestRate': string
  'server.wsThroughput': string
  'server.wsSentRate': string
  'server.wsRecvRate': string
  'server.advancedConfig': string
  'server.workers': string
  'server.workersHint': string
  'server.keepAlive': string
  'server.keepAliveHint': string
  'server.clientRequestTimeout': string
  'server.clientDisconnectTimeout': string
  'server.maxConnections': string
  'server.maxConnectionsHint': string
  'server.backlog': string
  'server.tcpNodelay': string
  'server.shutdownTimeout': string
  'server.wsMaxFrameSize': string
  'server.wsMaxFrameSizeHint': string
  'server.wsMaxMessageSize': string
  'server.wsMaxMessageSizeHint': string
  'server.resetDefaults': string
  'server.resetSuccess': string
  'server.collapse': string
  'server.expand': string
  'server.toggleOn': string
  'server.toggleOff': string

  // ==================== 链路加密（应用自有；T07 固定 required，不可关闭） ====================
  'linkCrypto.title': string
  'linkCrypto.policy': string
  'linkCrypto.policyDesc': string
  'linkCrypto.forced': string
  'linkCrypto.forcedPending': string
  'linkCrypto.currentOff': string
  'linkCrypto.currentPreferred': string
  'linkCrypto.requiredHint': string
  'linkCrypto.repairNeeded': string
  'linkCrypto.enforce': string
  'linkCrypto.enforced': string
  'linkCrypto.enforceFailed': string
  'linkCrypto.blockedIdentityMissing': string
  'linkCrypto.blockedWsUnsupported': string
  'linkCrypto.fingerprint': string
  'linkCrypto.fingerprintDesc': string
  'linkCrypto.capabilityMissing': string

  // ==================== 中转服务器（T14：部署文本 / 地址导入 / 连通性） ====================
  'relay.title': string
  'relay.moved.desc': string
  'relay.moved.loading': string
  'relay.moved.loadFailed': string
  'relay.moved.configured': string
  'relay.moved.empty': string
  'relay.moved.sourceCenter': string
  'relay.moved.sourceCache': string
  'relay.moved.centerError': string
  'relay.moved.migrationFailed': string
  'relay.moved.open': string
  'relay.moved.openUnavailable': string
  'relay.moved.wanDisabled': string
  'relay.moved.wanPolicyError': string

  // ==================== 应用级兜底（2026-10-27 自宿主 `desktop.notFound.*` / `desktop.runtimeUnexpected` 迁入） ====================
  'notFound.title': string
  'notFound.body': string
  'notFound.back': string
  runtimeUnexpected: string

  // ==================== 终端窗口标题（2026-10-27 自宿主 `common.misc.terminalTitle` 迁入） ====================
  'session.terminal.windowTitleWithName': string

  // ==================== 多任务卡片只读预览面（mountPreview · 2026-10-20） ====================
  'session.preview.eyebrow': string
  'session.preview.runningCount': string
  'session.preview.workspace': string
  'session.preview.empty': string
  'session.preview.emptyHint': string
  'session.preview.unavailable': string
  'session.preview.lastRoute': string
  'session.preview.status.idle': string
  'session.preview.status.stopping': string
  // ==================== Agent 管理域（原 agent-hub 并入，键保持 hub.* 前缀） ====================
  // ==================== 侧边栏 ====================
  'hub.sidebar.title': string

  // ==================== 顶部 tabs（变体 B） ====================
  'hub.tab.overview': string
  'hub.tab.install': string
  'hub.tab.skills': string
  'hub.tab.providers': string
  'hub.tab.stats': string
  'hub.tab.logs': string

  // ==================== 分区占位（票据 03–07 交付） ====================

  // ==================== 概览 · 环境条 ====================
  'hub.env.title': string
  'hub.env.os': string
  'hub.env.node': string
  'hub.env.npm': string
  'hub.env.pnpm': string
  'hub.env.registry': string
  'hub.env.python': string
  'hub.env.arch': string
  'hub.env.osVersion': string
  'hub.env.shell': string
  'hub.env.detect': string
  'hub.env.detecting': string
  'hub.env.none': string
  // 环境采集成功但某工具缺失（确认没装，不是探测失败）；node 另有专门文案
  'hub.env.notInstalled': string
  // 环境采集成功但没装 node（确认没装，不是探测失败）
  'hub.env.nodeMissing': string
  // 环境采集没结论（进程失败/超时/输出不可解析）
  'hub.env.detectFailed': string
  // 环境采集成功但没装 node：给「安装 Node.js（含 npm）」入口（P3）
  'hub.env.node.missing': string
  'hub.env.node.install': string

  // ==================== 概览 · CLI 卡片 ====================
  'hub.card.installed': string
  // 已装但未初始化（票 07：CLI 装了却零会话数据，如本机 codex）
  'hub.card.installedNoSessions': string
  'hub.card.notInstalled': string
  'hub.card.error': string
  // 探测没结论（unavailable）：与「未安装」严格区分
  'hub.card.unavailable': string
  'hub.card.retry': string
  'hub.card.detecting': string
  'hub.card.dual': string
  'hub.card.dualWarning': string
  // 并存安装归属：hub 自持 prefix（更新/卸载作用的那份）vs 外部副本
  'hub.card.pathManaged': string
  'hub.card.pathExternal': string
  'hub.card.cleanupHint': string
  'hub.card.versionUnknown': string
  'hub.card.idle': string
  'hub.card.method.npm-global': string
  'hub.card.method.native': string
  'hub.card.method.standalone': string
  'hub.card.method.unknown': string
  // ==================== 概览 · CLI 卸载（概览卡片动作） ====================
  'hub.card.uninstall': string
  'hub.card.uninstallDialogTitle': string
  'hub.card.uninstallDialogBody': string
  'hub.card.uninstallRunning': string
  'hub.card.uninstallHintDual': string
  'hub.card.uninstallHintMethod': string
  'hub.card.uninstallHintNode': string
  'hub.card.uninstallFailed': string
  'hub.card.uninstallRunFailed': string

  // ==================== 目录授权 ====================
  'hub.auth.banner': string
  'hub.agents.degraded': string
  'hub.auth.action': string

  // ==================== 安装与更新 · 测速/镜像（票据 03） ====================
  'hub.speed.title': string
  'hub.speed.action': string
  'hub.speed.testing': string
  'hub.speed.official': string
  'hub.speed.mirror': string
  'hub.speed.recommendMirror': string
  'hub.speed.recommendOfficial': string
  'hub.speed.current': string
  'hub.speed.fail': string
  'hub.speed.denied': string
  'hub.speed.consentAlwaysAsk': string
  'hub.speed.consentFailed': string
  'hub.speed.consentDroppedRecords': string
  'hub.speed.goto': string
  'hub.speed.recommended': string
  'hub.speed.currentTag': string
  'hub.speed.select': string
  'hub.speed.addCustom': string
  'hub.speed.addCustomPlaceholder': string
  'hub.speed.removeCustom': string
  'hub.speed.source.npmmirror': string
  'hub.speed.source.npmjs': string
  'hub.speed.source.huawei': string
  'hub.speed.source.tencent': string
  'hub.speed.source.yarn': string
  'hub.speed.source.custom': string
  'hub.mirror.persist': string
  'hub.mirror.persistConfirm': string
  'hub.mirror.restore': string
  'hub.mirror.tmp': string

  // ==================== 安装与更新 · CLI 行/控制台（票据 03） ====================
  'hub.inst.title': string
  'hub.inst.check': string
  'hub.inst.checking': string
  'hub.inst.install': string
  'hub.inst.update': string
  'hub.inst.latest': string
  // C 口径：生效副本由外部管理器持有 → Hub 不代为更新
  'hub.inst.externalManaged': string
  'hub.inst.owner.nvm': string
  'hub.inst.owner.npm': string
  'hub.inst.owner.pnpm': string
  'hub.inst.owner.volta': string
  'hub.inst.owner.native': string
  'hub.inst.owner.standalone': string
  'hub.inst.owner.system': string
  'hub.inst.owner.unknown': string
  'hub.inst.running': string
  'hub.inst.nodeGuide': string
  'hub.inst.copy': string
  'hub.inst.copied': string
  'hub.inst.done': string
  'hub.inst.failed': string
  // ADR 0030 业务错误码（guest bail_with_code!/user_facing_string，完整 key =
  // com.wasmnest.agent-hub.hub.inst.error.*）：用户可见拒绝的原因文案
  'hub.inst.error.busy': string
  'hub.inst.error.detectionPending': string
  'hub.inst.error.nodeMissing': string
  'hub.inst.error.externalManaged': string
  'hub.inst.error.externalManagedManual': string
  // 探测没结论（unavailable）：先重试检测，不是「不支持这种安装方式」
  'hub.inst.error.probeUnavailable': string
  'hub.inst.cancelled': string
  'hub.inst.cancel': string
  'hub.inst.outputEmpty': string
  'hub.inst.console': string

  // ==================== Node.js 环境引导（P3） ====================
  'hub.boot.confirm.title': string
  // 一句话说明「装什么、从哪来、多大」（参数：version / platform / host / size）
  'hub.boot.confirm.body': string
  // 安全告知：会把目录写进用户级 PATH（不是机器级、不写 shell rc）
  'hub.boot.confirm.path': string
  'hub.boot.row.version': string
  'hub.boot.row.platform': string
  'hub.boot.row.source': string
  'hub.boot.row.size': string
  'hub.boot.row.sha256': string
  'hub.boot.sha.show': string
  'hub.boot.sha.hide': string
  'hub.boot.start': string
  'hub.boot.close': string
  'hub.boot.cancel': string
  'hub.boot.retry': string
  'hub.boot.detail': string
  'hub.boot.detailHide': string
  // 已用时（参数：s = 秒）
  'hub.boot.elapsed': string
  'hub.boot.done': string
  // 已有可用 node：不下载、不改 PATH
  'hub.boot.already': string
  // 链式安装（参数：cli = 目标 CLI 展示名）：装完 node 自动继续装它
  'hub.boot.chain': string
  'hub.boot.phase.preflight': string
  'hub.boot.phase.downloading': string
  'hub.boot.phase.verifying': string
  'hub.boot.phase.extracting': string
  'hub.boot.phase.registering': string
  'hub.boot.phase.reprobing': string
  // 失败文案（guest `Code::as_str` → 短名映射）
  'hub.boot.failed.generic': string
  'hub.boot.failed.unsupportedPlatform': string
  'hub.boot.failed.insufficientSpace': string
  'hub.boot.failed.downloadFailed': string
  'hub.boot.failed.verifyFailed': string
  'hub.boot.failed.extractFailed': string
  'hub.boot.failed.registerPathFailed': string
  'hub.boot.failed.reprobeFailed': string
  'hub.boot.failed.cancelled': string
  // ADR 0030 业务码（guest bail_with_code!）：引导被拒（如有安装任务在跑）
  'hub.boot.error.busy': string

  // ==================== Node.js 运行时管理（P4：升级 / 移除） ====================
  // 本插件已装的版本（参数：version）
  'hub.env.node.managed': string
  // 有新钉住版本可升级（参数：version）
  'hub.env.node.upgrade': string
  'hub.env.node.remove': string
  // 旧版本目录删不掉（参数：paths）；只能提示重启后再清理
  'hub.env.node.cleanupPending': string
  'hub.remove.title': string
  'hub.remove.body': string
  // 后果告知（P4 硬要求）：已装 CLI 会暂时无法运行
  'hub.remove.warning': string
  'hub.remove.confirm': string
  'hub.remove.working': string
  'hub.remove.failed': string

  // ==================== Skills 管理（票据 04） ====================
  'hub.skill.scan': string
  'hub.skill.scanning': string
  'hub.skill.library': string
  'hub.skill.targetSync': string
  'hub.skill.targetStale': string
  'hub.skill.targetIdle': string
  'hub.skill.targetNoConvention': string
  'hub.skill.scanError': string
  'hub.skill.empty': string
  'hub.skill.emptyHint': string
  'hub.skill.edit': string
  'hub.skill.distribute': string
  'hub.skill.redistribute': string
  'hub.skill.distributing': string
  'hub.skill.status.libraryOnly': string
  'hub.skill.status.synced': string
  'hub.skill.status.stale': string
  'hub.skill.delete': string
  // 参数：name（skill 名）/ targets（已分发到的目标展示名）
  'hub.skill.deleteConfirm': string
  // 参数：name（skill 名）
  'hub.skill.deleteConfirmLibraryOnly': string
  'hub.skill.deleteConfirmGo': string
  'hub.skill.deleteCancel': string
  'hub.skill.deleting': string
  // 参数：name（skill 名）
  'hub.skill.deleteDone': string
  // 参数：name（skill 名）/ n（清理的副本数）
  'hub.skill.deleteDoneTargets': string
  'hub.skill.deleteFailed': string

  // ==================== Skills · GitHub 安装（票据 04） ====================
  'hub.skill.github.action': string
  'hub.skill.github.title': string
  'hub.skill.github.urlPlaceholder': string
  'hub.skill.github.hint': string
  'hub.skill.github.install': string
  'hub.skill.github.installing': string
  'hub.skill.github.installingHint': string
  'hub.skill.github.done': string
  'hub.skill.github.skipped': string
  'hub.skill.github.exists': string
  'hub.skill.github.overwrite': string
  'hub.skill.github.unreachable': string
  'hub.skill.github.failed': string

  // ==================== Skills · 搜索（本地 / skills.sh 联网） ====================
  'hub.skill.search.placeholder': string
  'hub.skill.search.local': string
  'hub.skill.search.remote': string
  'hub.skill.search.modeLabel': string
  // 参数：n（命中）/ total（库内总数）
  'hub.skill.search.localHint': string
  'hub.skill.search.remoteHint': string
  'hub.skill.search.action': string
  'hub.skill.search.searching': string
  'hub.skill.search.failed': string
  'hub.skill.search.installFailed': string
  'hub.skill.search.remoteIdle': string
  // 参数：q（查询串）
  'hub.skill.search.remoteEmpty': string
  'hub.skill.search.remoteEmptyHint': string
  // 参数：n（条数）/ q（查询串）
  'hub.skill.search.count': string
  'hub.skill.search.fallback': string
  // 参数：q（查询串）
  'hub.skill.search.noMatch': string
  'hub.skill.search.noMatchHint': string
  // 参数：n（安装量缩写）
  'hub.skill.search.installs': string
  'hub.skill.search.trustHigh': string
  'hub.skill.search.trustMid': string
  'hub.skill.search.trustLow': string
  'hub.skill.search.official': string
  'hub.skill.search.install': string
  'hub.skill.search.installingHint': string
  'hub.skill.search.notInstallable': string
  'hub.skill.search.notGitHub': string
  'hub.skill.search.notGitHubSource': string

  // ==================== Skills · 分页 ====================
  // 参数：from（当前页首条序号）/ to（当前页末条序号）/ total（总条数）
  'hub.skill.pager.range': string
  'hub.skill.pager.prev': string
  'hub.skill.pager.next': string
  'hub.skill.pager.label': string

  // ==================== Skills · 本地导入（票据 04） ====================
  'hub.skill.import.action': string
  'hub.skill.import.exists': string
  'hub.skill.import.overwrite': string
  'hub.skill.import.authDenied': string
  'hub.skill.import.done': string
  'hub.skill.import.failed': string

  // ==================== Skills · 只读预览 ====================
  'hub.skill.preview.title': string
  'hub.skill.preview.back': string
  'hub.skill.preview.loadFailed': string
  'hub.skill.preview.retry': string
  'hub.skill.preview.backToTop': string
  'hub.skill.backToTop': string

  // ==================== Skills · 编辑器（票据 04） ====================
  'hub.skill.editor.title': string
  'hub.skill.editor.back': string
  'hub.skill.editor.save': string
  'hub.skill.editor.clean': string
  'hub.skill.editor.saved': string
  'hub.skill.editor.previewTitle': string
  'hub.skill.editor.confirmSave': string
  'hub.skill.editor.continueEdit': string
  'hub.skill.editor.conflict': string
  'hub.skill.editor.overwriteMine': string
  'hub.skill.editor.reload': string
  'hub.skill.editor.loadFailed': string
  'hub.skill.editor.retry': string

  // ==================== 供应商管理（票据 05） ====================
  'hub.pv.secure': string
  'hub.pv.new': string
  'hub.pv.import': string
  'hub.pv.importing': string
  'hub.pv.importDone': string
  'hub.pv.importSkipped': string
  'hub.pv.importNone': string
  'hub.pv.importFailed': string
  'hub.pv.deleteFailed': string
  'hub.pv.toast.created': string
  'hub.pv.toast.updated': string
  'hub.pv.toast.deleted': string
  'hub.pv.toast.applied': string
  'hub.pv.keyMask': string
  'hub.pv.empty': string
  'hub.pv.emptyHint': string
  'hub.pv.source.imported': string
  'hub.pv.source.manual': string
  'hub.pv.style.openai': string
  'hub.pv.style.anthropic': string
  'hub.pv.style.gemini': string
  'hub.pv.style.custom': string
  'hub.pv.models': string
  'hub.pv.modelsMissing': string
  'hub.pv.apply': string
  'hub.pv.edit': string
  'hub.pv.delete': string
  'hub.pv.deleteConfirm': string

  // ==================== 供应商 · claude 只读视图（票据 05） ====================
  'hub.pv.claude.title': string
  'hub.pv.claude.none': string
  'hub.pv.claude.bridge': string
  'hub.pv.claude.baseUrl': string
  'hub.pv.claude.model': string
  'hub.pv.claude.token': string

  // ==================== 供应商 · 编辑器（票据 05） ====================
  'hub.pv.editor.titleNew': string
  'hub.pv.editor.titleEdit': string
  'hub.pv.editor.close': string
  'hub.pv.editor.required': string
  'hub.pv.editor.template': string
  'hub.pv.editor.templateOverwrite': string
  'hub.pv.editor.templateOverwriteConfirm': string
  'hub.pv.editor.name': string
  'hub.pv.editor.baseUrl': string
  'hub.pv.editor.apiStyle': string
  'hub.pv.editor.models': string
  'hub.pv.editor.modelsUrl': string
  'hub.pv.editor.modelsUrlHint': string
  'hub.pv.editor.modelsUrlDerive': string
  'hub.pv.editor.modelsFetch': string
  'hub.pv.editor.modelsFetching': string
  'hub.pv.editor.modelsFetchFailed': string
  'hub.pv.editor.modelsAddAll': string
  'hub.pv.editor.modelsEmpty': string
  'hub.pv.editor.nameExists': string
  'hub.pv.editor.saveFailed': string
  'hub.pv.editor.save': string
  'hub.pv.editor.cancel': string
  'hub.pv.editor.key': string
  'hub.pv.editor.keyNew': string
  'hub.pv.editor.keyPlaceholder': string
  'hub.pv.editor.keyHint': string
  'hub.pv.editor.keyClear': string
  'hub.pv.editor.keyKeep': string

  // ==================== 供应商 · 应用（票据 05） ====================
  'hub.pv.apply.title': string
  'hub.pv.apply.back': string
  'hub.pv.apply.note': string
  'hub.pv.apply.noteNone': string
  'hub.pv.apply.target': string
  'hub.pv.apply.targetHint': string
  'hub.pv.apply.targetName': string
  'hub.pv.apply.targetNameHint': string
  'hub.pv.apply.codexUnsupported': string
  'hub.pv.apply.keyMode': string
  'hub.pv.apply.keyStored': string
  'hub.pv.apply.keyStoredHint': string
  'hub.pv.apply.keyInline': string
  'hub.pv.apply.keySource': string
  'hub.pv.apply.keySourceMask': string
  'hub.pv.apply.keyNone': string
  'hub.pv.apply.write': string
  'hub.pv.apply.writing': string
  'hub.pv.apply.restartHint': string
  'hub.pv.apply.conflict': string
  'hub.pv.apply.conflictConfirm': string
  'hub.pv.apply.noModels': string
  'hub.pv.apply.noModelsHint': string
  'hub.pv.apply.reason.bridge': string
  'hub.pv.apply.reason.writeFailed': string
  'hub.pv.apply.reason.dialect': string
  'hub.pv.apply.reason.envKey': string
  'hub.pv.apply.codex.envKey': string
  'hub.pv.apply.codex.envKeyHint': string
  'hub.pv.apply.codex.switchHint': string
  'hub.pv.apply.codex.dialectBlocked': string
  'hub.pv.apply.partial': string
  'hub.pv.apply.failed': string
  // ==================== 使用统计看板（票据 06 + 改版） ====================
  'hub.st.syncedTag': string
  'hub.st.syncing': string
  'hub.st.scanning': string
  'hub.st.scanNow': string
  // ---------- 时间窗 ----------
  'hub.st.range': string
  'hub.st.range.0': string
  'hub.st.range.7': string
  'hub.st.range.30': string
  'hub.st.range.90': string
  // ---------- KPI 卡 ----------
  'hub.st.kpi.sessions': string
  'hub.st.kpi.sessionsSub': string
  'hub.st.kpi.tokens': string
  'hub.st.kpi.tokensSub': string
  'hub.st.kpi.cache': string
  'hub.st.kpi.cacheSub': string
  'hub.st.kpi.duration': string
  'hub.st.kpi.durationSub': string
  'hub.st.kpi.cost': string
  'hub.st.kpi.costSub': string
  'hub.st.kpi.costNone': string
  'hub.st.kpi.coverage': string
  'hub.st.kpi.coverageVal': string
  'hub.st.kpi.coverageSub': string
  'hub.st.kpi.range': string
  'hub.st.kpi.noRange': string
  // ---------- 指标（趋势 / 排行 / 占比共用） ----------
  'hub.st.metricLabel': string
  'hub.st.metric.tokens': string
  'hub.st.metric.tokens_in': string
  'hub.st.metric.tokens_out': string
  'hub.st.metric.tokens_cache_read': string
  'hub.st.metric.tokens_cache_write': string
  'hub.st.metric.tokens_reasoning': string
  'hub.st.metric.sessions': string
  'hub.st.metric.cost_total': string
  'hub.st.metric.duration_ms': string
  // ---------- 趋势图 ----------
  'hub.st.trend.title': string
  'hub.st.trend.mode.total': string
  'hub.st.trend.mode.stack': string
  'hub.st.trend.table': string
  'hub.st.trend.chart': string
  'hub.st.trend.empty': string
  'hub.st.trend.col.day': string
  // ---------- 节奏热力图（7×24） ----------
  'hub.st.heat.title': string
  'hub.st.heat.sub': string
  'hub.st.heat.empty': string
  'hub.st.heat.aria': string
  'hub.st.heat.peak': string
  'hub.st.heat.peakShort': string
  'hub.st.heat.noPeak': string
  'hub.st.heat.rowTotal': string
  'hub.st.heat.legendLow': string
  'hub.st.heat.dow.0': string
  'hub.st.heat.dow.1': string
  'hub.st.heat.dow.2': string
  'hub.st.heat.dow.3': string
  'hub.st.heat.dow.4': string
  'hub.st.heat.dow.5': string
  'hub.st.heat.dow.6': string
  // ---------- CLI 占比环 ----------
  'hub.st.donut.title': string
  'hub.st.donut.sub': string
  'hub.st.donut.empty': string
  // ---------- 排行 ----------
  'hub.st.bars.projects': string
  'hub.st.bars.models': string
  'hub.st.bars.empty': string
  'hub.st.bars.more': string
  'hub.st.modelMessages': string
  'hub.st.noProject': string
  'hub.st.empty': string
  'hub.st.emptyWindow': string
  // 数据清空（票 07：全量保留 + 手动清空）
  'hub.st.clearData': string
  'hub.st.clearDataAsk': string
  'hub.st.clearDataConfirm': string
  'hub.st.clearDataCancel': string
  'hub.st.clearDataDone': string
  'hub.st.clearDataFailed': string
  // 适配器降级（票 07：opencode SQLite 源的机器可读 code → 界面文案）
  'hub.st.degraded': string
  'hub.st.degraded.sqlite3-missing': string
  'hub.st.degraded.db-missing': string
  'hub.st.degraded.query-failed': string

  // ==================== 会话日志（改版：来源 / 查询 / 分页 / 详情） ====================
  'hub.lg.sources.title': string
  'hub.lg.sources.builtin': string
  'hub.lg.sources.custom': string
  'hub.lg.sources.scan': string
  'hub.lg.sources.add': string
  'hub.lg.sources.addDir': string
  'hub.lg.sources.builtinPath': string
  'hub.lg.sources.addName': string
  'hub.lg.sources.nameCustom': string
  'hub.lg.sources.namePick': string
  'hub.lg.sources.pathDuplicate': string
  'hub.lg.sources.addPath': string
  'hub.lg.sources.pick': string
  'hub.lg.sources.picking': string
  'hub.lg.sources.pickFailed': string
  'hub.lg.sources.confirm': string
  'hub.lg.sources.cancel': string
  'hub.lg.sources.removeSource': string
  'hub.lg.sources.removePath': string
  'hub.lg.sources.noScan': string
  'hub.lg.sources.sessions': string
  'hub.lg.sources.files': string
  'hub.lg.sources.kind.jsonl': string
  'hub.lg.sources.kind.sqlite': string
  'hub.lg.sources.addFailed': string
  // ADR 0030 业务错误码（guest bail_with_code!，完整 key =
  // com.wasmnest.agent-hub.hub.lg.sources.error.*）：来源/目录增删被拒的原因文案
  'hub.lg.sources.error.nameTaken': string
  'hub.lg.sources.error.pathTaken': string
  'hub.lg.sources.error.sqliteReadonly': string
  'hub.lg.sources.error.builtinProtected': string
  'hub.lg.sources.error.lastPathProtected': string
  'hub.lg.sources.removeFailed': string
  'hub.lg.sources.addPathFailed': string
  'hub.lg.sources.removePathFailed': string
  'hub.lg.sources.scanTimeout': string
  'hub.lg.sources.scanUnreadable': string
  'hub.lg.sources.scanInterrupted': string
  'hub.lg.sources.scanFailed': string
  'hub.lg.filter.agent': string
  'hub.lg.filter.all': string
  'hub.lg.filter.keyword': string
  'hub.lg.filter.keywordPh': string
  'hub.lg.filter.from': string
  'hub.lg.filter.to': string
  'hub.lg.filter.fromPh': string
  'hub.lg.filter.toPh': string
  'hub.lg.filter.dpSelect': string
  'hub.lg.filter.dpCancel': string
  'hub.lg.filter.dpNow': string
  'hub.lg.filter.query': string
  'hub.lg.filter.reset': string
  'hub.lg.col.agent': string
  'hub.lg.col.session': string
  'hub.lg.col.project': string
  'hub.lg.col.started': string
  'hub.lg.col.duration': string
  'hub.lg.col.tokens': string
  'hub.lg.row.open': string
  /** 正在使用的项目会话徽标（扫描时按配置/最新会话标记） */
  'hub.lg.row.current': string
  /** 当前行 title 提示 */
  'hub.lg.row.currentTip': string
  'hub.lg.noMatch': string
  'hub.lg.pager.total': string
  'hub.lg.pager.page': string
  'hub.lg.pager.prev': string
  'hub.lg.pager.next': string
  'hub.lg.detail.back': string
  'hub.lg.detail.tabChat': string
  'hub.lg.detail.tabRaw': string
  'hub.lg.detail.expand': string
  'hub.lg.detail.collapse': string
  /** 工具卡身展开（与「展开全文」区分：展开的是参数 / 输出） */
  'hub.lg.detail.expandDetail': string
  /** guest 上限截断提示（票 B4 的可做部分） */
  'hub.lg.detail.truncated': string
  'hub.lg.detail.viewRaw': string
  /** 任务记录快捷跳转：回到顶部 / 滑到最底 */
  'hub.lg.detail.toTop': string
  'hub.lg.detail.toBottom': string
  /** guest 非文本块占位 token 的本地化（带块类型；类型名由 guest 给，不翻译） */
  'hub.lg.nonTextBlock': string
  /** 同上，但块类型缺失 / 形态不符 guest 校验 */
  'hub.lg.nonTextBlockUnknown': string
  'hub.lg.noSource': string
  'hub.lg.eventsTruncated': string
  'hub.lg.rawTruncated': string
  'hub.lg.noEvents': string
  /** 「原始 JSONL」页签空态（SQLite 来源恒空，不是加载失败） */
  'hub.lg.noRaw': string
  'hub.lg.role.user': string
  'hub.lg.role.assistant': string
  /** pi 思考事件（assistant content 的 thinking 块；默认折叠 + 弱化样式） */
  'hub.lg.role.thinking': string
  'hub.lg.role.tool': string
  'hub.lg.role.system': string

  // ==================== 恢复会话（日志详情 → CLI resume） ====================
  /** 详情头卡按钮：用当前 CLI resume 这条日志会话 */
  'hub.lg.resume.open': string
  'hub.lg.resume.openTip': string
  'hub.lg.resume.title': string
  'hub.lg.resume.session': string
  'hub.lg.resume.confirm': string
  'hub.lg.resume.required': string
  'hub.lg.resume.failed': string
  /** 无法生成恢复命令（缺 CLI 会话 ID / agent 不支持 / 会话 ID 未过安全校验） */
  'hub.lg.resume.unsupported': string
  'hub.lg.resume.loading': string

  // ==================== 多任务卡片只读预览面（mountPreview） ====================
  'hub.preview.subtitle': string
  'hub.preview.loading': string
  'hub.preview.empty': string
  'hub.preview.emptyHint': string
  'hub.preview.installedCount': string
  'hub.preview.sessionCount': string
  'hub.preview.sessionUnknown': string
  'hub.preview.notInstalled': string
  'hub.preview.detecting': string
  'hub.preview.error': string
  'hub.preview.idle': string
  'hub.preview.lastRoute': string
  'hub.launch.open': string
  'hub.launch.title': string
  'hub.launch.env': string
  'hub.launch.env.linux': string
  'hub.launch.env.wsl2': string
  'hub.launch.env.windows': string
  'hub.launch.workingDir': string
  'hub.launch.workingDirPh': string
  'hub.launch.command': string
  'hub.launch.browse': string
  'hub.launch.required': string
  'hub.launch.failed': string
  'hub.launch.confirm': string
  'hub.launch.starting': string
  'hub.launch.cancel': string
  'hub.inst.error.sessionRunning': string

  'hub.pv.importHub': string
  'hub.pv.importHubing': string
  'hub.pv.importHubDone': string
  'hub.pv.importHubFailed': string
  'hub.pv.importAuthDenied': string

  // ==================== 配置一键备份 ====================
  'hub.backup.action': string
  'hub.backup.title': string
  'hub.backup.intro': string
  'hub.backup.scope': string
  'hub.backup.sharedSkills': string
  'hub.backup.presets': string
  'hub.backup.location': string
  'hub.backup.pick': string
  'hub.backup.warning': string
  'hub.backup.last': string
  'hub.backup.lastMeta': string
  'hub.backup.lastFailed': string
  'hub.backup.start': string
  'hub.backup.running': string
  'hub.backup.close': string
  'hub.backup.loading': string
  'hub.backup.empty': string
  'hub.backup.success': string
  'hub.backup.failed': string
  'hub.backup.kind.settings': string
  'hub.backup.kind.providers': string
  'hub.backup.kind.mcp': string
  'hub.backup.kind.skills': string
  'hub.backup.kind.plugins': string
  'hub.backup.error.invalidDir': string
  'hub.backup.error.authDenied': string
  'hub.backup.error.empty': string
  'hub.backup.error.timeout': string
  'hub.backup.error.failed': string

  // ==================== 配置一键还原 ====================
  'hub.restore.action': string
  'hub.restore.title': string
  'hub.restore.intro': string
  'hub.restore.empty': string
  'hub.restore.pick': string
  'hub.restore.repick': string
  'hub.restore.file': string
  'hub.restore.fileMeta': string
  'hub.restore.crossPlatform': string
  'hub.restore.scope': string
  'hub.restore.noneInstalled': string
  'hub.restore.agentMeta': string
  'hub.restore.skip.notInstalled': string
  'hub.restore.skip.unknownInstall': string
  'hub.restore.skip.missingFiles': string
  'hub.restore.skip.unknownAgent': string
  'hub.restore.unknownAgents': string
  'hub.restore.sharedSkills': string
  'hub.restore.presets': string
  'hub.restore.warning': string
  'hub.restore.last': string
  'hub.restore.lastMeta': string
  'hub.restore.lastFailed': string
  'hub.restore.start': string
  'hub.restore.running': string
  'hub.restore.close': string
  'hub.restore.loading': string
  'hub.restore.success': string
  'hub.restore.failed': string
  'hub.restore.error.invalidFile': string
  'hub.restore.error.invalidArchive': string
  'hub.restore.error.authDenied': string
  'hub.restore.error.empty': string
  'hub.restore.error.timeout': string
  'hub.restore.error.partial': string
  'hub.restore.error.failed': string

  // ==================== 项目与运行（ADR 0003 / issue #23 M2） ====================
  'project.sidebar.title': string

  // 项目管理动作
  'project.button.refresh': string
  'project.button.new': string
  'project.button.create': string
  'project.button.cancel': string
  'project.button.save': string
  'project.button.rename': string
  'project.button.remove': string
  'project.button.browse': string
  'project.button.open': string
  'project.button.openCode': string
  'project.button.open.tooltip': string
  'project.button.openCode.tooltip': string

  // 空态
  'project.empty.noProjects': string
  'project.empty.noProjectsHint': string

  // 新建 / 改名表单
  'project.form.title.new': string
  'project.form.title.rename': string
  'project.form.name': string
  'project.form.namePlaceholder': string
  'project.form.environment': string
  'project.form.wslDistro': string
  'project.form.wslDistroPlaceholder': string
  'project.form.workingDir': string
  'project.form.workingDirPlaceholder': string
  'project.form.required': string
  'project.form.pickFailed': string
  // 执行环境选项（按宿主平台过滤；与会话表单同一套展示口径）
  'project.form.env.windows': string
  'project.form.env.wsl2': string
  'project.form.env.linux': string
  'project.form.wslInitializing': string
  'project.form.wslNotDetected': string

  // 项目卡
  'project.card.activeRuns': string
  'project.card.runCount': string
  'project.card.lastActivity': string
  'project.card.noActivity': string
  'project.card.lastAgent': string

  // 确认与提示
  'project.confirm.removeTitle': string
  'project.confirm.removeMsg': string
  'project.toast.created': string
  'project.toast.existed': string
  'project.toast.authPending': string
  'project.toast.renamed': string
  'project.toast.removed': string
  'project.toast.refreshed': string
  'project.error.loadFailed': string
  'project.error.createFailed': string
  'project.error.renameFailed': string
  'project.error.removeFailed': string
  'project.error.openFailed': string
  'project.error.notFound': string

  // 相对时间
  'project.time.justNow': string
  'project.time.minutesAgo': string
  'project.time.hoursAgo': string
  'project.time.daysAgo': string

  // 工作台
  'project.workbench.back': string
  'project.workbench.activeRuns': string

  // 主视图切换（终端 / 工程文件）
  'project.mainView.switch': string
  'project.mainView.terminal': string
  'project.mainView.files': string

  // 分栏拖拽（三栏宽度调整）
  'project.split.resizeRuns': string
  'project.split.resizeInspector': string
  'project.split.resizeHint': string

  // 两侧面板折叠（收起后留窄轨，恢复入口不靠悬停）
  'project.run.collapse': string
  'project.run.expand': string
  'project.inspector.collapse': string
  'project.inspector.expand': string

  // 运行
  'project.run.title': string
  'project.run.noProject': string
  'project.run.new': string
  'project.run.empty': string
  'project.run.emptyHint': string
  'project.run.pickAgent': string
  'project.run.starting': string
  'project.run.startFailed': string
  'project.run.stop': string
  'project.run.stopFailed': string
  'project.run.openWindow': string
  'project.run.agentMissing': string
  'project.run.agentUnknown': string
  'project.run.installHint': string
  'project.run.agentTerminal': string
  'project.run.terminalHint': string
  'project.run.detectingAgents': string
  'project.run.noAgentInstalled': string
  'project.run.agentSessionId': string
  'project.run.copyId': string
  'project.run.copied': string

  // 终端主面（CLI 为核心：对话经 CLI 直接进行，前端不渲染对话流）
  'project.terminal.title': string
  'project.terminal.empty': string
  'project.terminal.emptyHint': string
  'project.terminal.runEnded': string
  'project.terminal.runEndedHint': string
  'project.structured.eyebrow': string
  'project.structured.refresh': string
  'project.structured.refreshing': string
  'project.structured.adapter': string
  'project.structured.adapterVersion': string
  'project.structured.agentSession': string
  'project.structured.sidecar': string
  'project.structured.unknown': string
  'project.structured.notEstablished': string
  'project.structured.released': string
  'project.structured.failureTitle': string
  'project.structured.diagnostics': string
  'project.structured.emptyLog': string
  'project.structured.diagnosticsFailed': string
  'project.structured.constraintNote': string
  'project.structured.noTerminal': string
  // 拼屏（多终端同屏：只铺存活运行，最多 4 格）
  'project.terminal.tileMode': string
  'project.terminal.singleMode': string
  'project.terminal.tileEmpty': string
  'project.terminal.tileEmptyHint': string
  'project.terminal.tileHidden': string
  // 拼屏范围：本项目 / 全部项目（跨项目并线）
  'project.terminal.scope': string
  'project.terminal.scopeProject': string
  'project.terminal.scopeAll': string

  // 运行内 agent 控制（模型 / 思考等级下拉）
  'project.agent.modelNone': string
  'project.agent.thinkingNone': string
  'project.agent.switchHint': string
  'project.agent.setFailed': string
  'project.agent.reason.runEnded': string
  'project.agent.reason.agentUnsupported': string
  'project.agent.reason.bridgeOffline': string
  'project.agent.reason.noPty': string
  'project.agent.reason.codexUpdateRequired': string
  'project.agent.reason.thinkingUnsupported': string
  'project.agent.reason.modelUnknown': string
  'project.agent.reason.levelUnknown': string
  'project.agent.reason.invalidValue': string

  // 检查器
  'project.inspector.title': string
  'project.inspector.changes': string
  'project.inspector.noSelection': string
  'project.inspector.changesEmpty': string

  // 文件页签（项目工作目录树 / 只读查看器）
  'project.git.title': string
  'project.git.refresh': string
  'project.git.loading': string
  'project.git.empty': string
  'project.git.emptyHint': string
  'project.git.notRepo': string
  'project.git.notRepoHint': string
  'project.git.loadFailed': string
  'project.git.retry': string
  'project.git.commitCount': string
  'project.git.truncated': string
  'project.git.detached': string
  'project.git.noSubject': string

  'project.files.title': string
  'project.files.explorerTitle': string
  'project.files.collapseExplorer': string
  'project.files.expandExplorer': string
  'project.files.refresh': string
  'project.files.collapseAll': string
  'project.files.changedCount': string
  'project.files.viewDiffStatus': string
  'project.files.statusModified': string
  'project.files.statusAdded': string
  'project.files.statusUntracked': string
  'project.files.statusDeleted': string
  'project.files.statusRenamed': string
  'project.files.statusConflicted': string
  'project.files.changesUnavailable': string
  'project.files.changesFailed': string
  'project.files.changesUnavailableHint': string
  'project.files.loading': string
  'project.files.empty': string
  'project.files.loadFailed': string
  'project.files.retry': string
  'project.files.tabs': string
  'project.files.openHint': string
  'project.files.openHintDetail': string
  'project.files.closeTab': string
  'project.files.ariaLabel': string
  'project.files.settings': string
  'project.files.splitToggle': string
  'project.files.splitActive': string
  'project.files.splitUnavailable': string
  'project.files.splitNarrowHint': string
  'project.files.paneEmpty': string
  'project.files.paneEmptyHint': string
  'project.files.menuCopyRelative': string
  'project.files.menuCopyAbsolute': string
  'project.files.copiedRelative': string
  'project.files.copiedAbsolute': string
  'project.files.copyFailed': string
  'project.files.absoluteDisabledHint': string
  'project.files.menuClose': string
  'project.files.menuCloseOthers': string
  'project.files.menuCloseRight': string
  'project.files.menuCloseAll': string
  'project.files.menuOpenRight': string
  'project.files.onlyTabHint': string
  'project.files.noTabRightHint': string
  'project.files.markdownPreview': string
  'project.files.markdownSource': string
  'project.files.switchToPreview': string
  'project.files.switchToSource': string
  'project.files.markdownPreviewTooLarge': string
  'project.fileViewer.loading': string
  'project.fileViewer.loadFailed': string
  'project.fileViewer.empty': string
  'project.fileViewer.lines': string
  'project.fileViewer.copyPath': string
  'project.fileViewer.copied': string
  'project.fileViewer.highlightSkipped': string
  'project.fileViewer.highlightOff': string
  'project.fileViewer.highlightFailed': string
  'project.fileViewer.deleted': string
  'project.fileViewer.breadcrumb': string
  'project.fold.expand': string
  'project.fold.collapse': string
  'project.fold.placeholder': string
  'project.fileFind.placeholder': string
  'project.fileFind.gotoPlaceholder': string
  'project.fileFind.count': string
  'project.fileFind.noResults': string
  'project.fileFind.gotoHint': string
  'project.fileFind.prev': string
  'project.fileFind.next': string
  'project.fileFind.close': string
  'project.fileDiff.baseline': string
  'project.fileDiff.loading': string
  'project.fileDiff.loadFailed': string
  'project.fileDiff.lines': string
  'project.fileDiff.close': string
  'project.fileDiff.noticeNotRepo': string
  'project.fileDiff.noticeBinary': string
  'project.fileDiff.noticeEmpty': string
  'project.fileDiff.noticeTruncated': string
  'project.outline.title': string
  'project.outline.placeholder': string
  'project.outline.loading': string
  'project.outline.empty': string
  'project.outline.truncated': string
  'project.outline.unsupportedLanguage': string
  'project.outline.tooLarge': string
  'project.outline.parseFailed': string
  'project.outline.loadFailed': string
  'project.outline.close': string
  'project.definition.title': string
  'project.definition.loading': string
  'project.definition.notFound': string
  'project.definition.noCursor': string
  'project.definition.truncated': string
  'project.definition.loadFailed': string
  'project.definition.close': string
  'project.files.viewDiff': string
  'project.fileViewer.close': string

  // 代码显示设置（工程文件视图的浮动设置面板）
  'project.codeSettings.title': string
  'project.codeSettings.appearance': string
  'project.codeSettings.appearanceDark': string
  'project.codeSettings.appearanceLight': string
  'project.codeSettings.theme': string
  'project.codeSettings.themeVscode': string
  'project.codeSettings.themeVitesse': string
  'project.codeSettings.themeGithub': string
  'project.codeSettings.themeOne': string
  'project.codeSettings.themeSolarized': string
  'project.codeSettings.themeMonokai': string
  'project.codeSettings.themeNord': string
  'project.codeSettings.fontFamily': string
  'project.codeSettings.fontFamilyVscode': string
  'project.codeSettings.fontFamilySystem': string
  'project.codeSettings.fontFamilyLigatures': string
  'project.codeSettings.fontSize': string
  'project.codeSettings.tabSize': string
  'project.codeSettings.wordWrap': string
  'project.codeSettings.wrapHint': string
  'project.codeSettings.lineNumbers': string
  'project.codeSettings.highlight': string
  'project.codeSettings.reset': string
  'project.codeSettings.saveFailed': string
  'project.codeSettings.themeUnavailable': string

  // ==================== Agent 编排 ====================
  'orchestration.sidebar.title': string
  'orchestration.list.title': string
  'orchestration.list.refresh': string
  'orchestration.list.create': string
  'orchestration.list.empty': string
  'orchestration.list.emptyHint': string
  'orchestration.list.templateHint': string
  'orchestration.list.loading': string
  'orchestration.list.noMatches': string
  'orchestration.list.clearFilters': string
  'orchestration.list.filterProject': string
  'orchestration.list.filterStatus': string
  'orchestration.list.allProjects': string
  'orchestration.list.allStatuses': string
  'orchestration.list.progress': string
  'orchestration.list.failedCount': string
  'orchestration.list.updatedAt': string
  'orchestration.list.loadFailed': string
  'orchestration.list.openFailed': string
  'orchestration.list.delete': string
  'orchestration.list.noPlanTag': string
  // 任务：选择已有编排（工作流模板）后的一次执行
  'orchestration.tasks.title': string
  'orchestration.tasks.create': string
  'orchestration.tasks.createTitle': string
  'orchestration.tasks.empty': string
  'orchestration.tasks.emptyHint': string
  'orchestration.tasks.noTemplates': string
  'orchestration.tasks.noTemplatesHint': string
  'orchestration.tasks.goToTemplates': string
  'orchestration.tasks.template': string
  'orchestration.tasks.templateNodes': string
  'orchestration.tasks.name': string
  'orchestration.tasks.goal': string
  'orchestration.tasks.submitHint': string
  'orchestration.tasks.submit': string
  'orchestration.tasks.submitting': string
  'orchestration.tasks.cancel': string
  'orchestration.tasks.started': string
  'orchestration.tasks.startedWithWarning': string
  'orchestration.tasks.planInvalid': string
  'orchestration.tasks.createFailed': string
  'orchestration.tasks.templateRequired': string
  'orchestration.tasks.nameRequired': string
  'orchestration.tasks.goalRequired': string
  'orchestration.tasks.fromTemplate': string
  'orchestration.create.title': string
  'orchestration.create.project': string
  'orchestration.create.name': string
  'orchestration.create.goal': string
  'orchestration.create.mode': string
  'orchestration.create.modeManual': string
  'orchestration.create.modeAuto': string
  'orchestration.create.modeAutoUnavailable': string
  'orchestration.create.submit': string
  'orchestration.create.cancel': string
  'orchestration.create.failed': string
  'orchestration.create.projectRequired': string
  'orchestration.delete.title': string
  'orchestration.delete.message': string
  'orchestration.delete.confirm': string
  'orchestration.delete.cancel': string
  'orchestration.delete.success': string
  'orchestration.delete.failed': string
  'orchestration.delete.worktreeWarnings': string
  'orchestration.detail.back': string
  'orchestration.detail.approve': string
  'orchestration.detail.start': string
  'orchestration.detail.pause': string
  'orchestration.detail.resume': string
  'orchestration.detail.cancel': string
  'orchestration.detail.editPlan': string
  'orchestration.detail.replan': string
  'orchestration.detail.goal': string
  'orchestration.detail.template': string
  'orchestration.detail.templateMissing': string
  'orchestration.detail.participants': string
  'orchestration.detail.participantActive': string
  'orchestration.detail.participantFailed': string
  'orchestration.detail.workflow': string
  'orchestration.detail.pipeline': string
  'orchestration.detail.plan': string
  'orchestration.detail.timeline': string
  'orchestration.detail.evidence': string
  'orchestration.detail.budget': string
  'orchestration.detail.budgetValue': string
  'orchestration.detail.planRev': string
  'orchestration.detail.approved': string
  'orchestration.detail.notApproved': string
  'orchestration.detail.noPlan': string
  'orchestration.detail.noPlanHint': string
  'orchestration.detail.noPlanAutoHint': string
  'orchestration.detail.planningHint': string
  'orchestration.detail.plannerOutput': string
  'orchestration.detail.nodeAttempt': string
  'orchestration.detail.scope': string
  'orchestration.detail.readOnly': string
  'orchestration.detail.acceptance': string
  'orchestration.detail.openTerminal': string
  'orchestration.detail.retry': string
  'orchestration.detail.retryForce': string
  'orchestration.detail.retryForceConfirm': string
  'orchestration.detail.retryForceConfirmYes': string
  'orchestration.detail.retryForceCancel': string
  'orchestration.detail.skip': string
  'orchestration.detail.failure': string
  'orchestration.detail.actionFailed': string
  'orchestration.detail.loading': string
  'orchestration.detail.loadFailed': string
  'orchestration.detail.cancelling': string
  'orchestration.detail.eventsTruncated': string
  'orchestration.detail.legend': string
  'orchestration.detail.waitingEvidence': string
  'orchestration.detail.noNodeActions': string
  'orchestration.detail.noAgentNodes': string
  'orchestration.detail.clearAgentFilter': string
  'orchestration.pipeline.duration': string
  'orchestration.planEditor.title': string
  'orchestration.planEditor.addNode': string
  'orchestration.planEditor.removeNode': string
  'orchestration.planEditor.nodeKey': string
  'orchestration.planEditor.nodeTitle': string
  'orchestration.planEditor.nodeRole': string
  'orchestration.planEditor.nodeAgent': string
  'orchestration.planEditor.nodePrompt': string
  'orchestration.planEditor.nodeDeps': string
  'orchestration.planEditor.nodeScope': string
  'orchestration.planEditor.nodeAcceptance': string
  'orchestration.planEditor.acceptanceNone': string
  'orchestration.planEditor.acceptanceCommand': string
  'orchestration.planEditor.acceptanceVerdict': string
  'orchestration.planEditor.command': string
  'orchestration.planEditor.cwd': string
  'orchestration.planEditor.timeout': string
  'orchestration.planEditor.maxAttempts': string
  'orchestration.planEditor.maxParallel': string
  'orchestration.planEditor.save': string
  'orchestration.planEditor.cancel': string
  'orchestration.planEditor.scopeHint': string
  'orchestration.planEditor.decrease': string
  'orchestration.planEditor.increase': string
  'orchestration.planEditor.errors': string
  'orchestration.timeline.empty': string
  'orchestration.evidence.empty': string
  'orchestration.evidence.diff': string
  'orchestration.evidence.command': string
  'orchestration.evidence.verdict': string
  'orchestration.evidence.note': string
  'orchestration.evidence.exitCode': string
  'orchestration.evidence.output': string
  'orchestration.evidence.signal': string
  'orchestration.evidence.timeout': string
  'orchestration.agent.ready': string
  'orchestration.agent.notReady': string
  'orchestration.mode.manual': string
  'orchestration.mode.auto': string
  'orchestration.time.secondsAgo': string
  'orchestration.time.minutesAgo': string
  'orchestration.time.hoursAgo': string
  'orchestration.time.daysAgo': string
  'orchestration.status.draft': string
  'orchestration.status.planning': string
  'orchestration.status.awaiting-approval': string
  'orchestration.status.running': string
  'orchestration.status.pausing': string
  'orchestration.status.paused': string
  'orchestration.status.cancelling': string
  'orchestration.status.cancelled': string
  'orchestration.status.completed': string
  'orchestration.status.failed': string
  'orchestration.status.budget-exhausted': string
  'orchestration.nodeStatus.pending': string
  'orchestration.nodeStatus.ready': string
  'orchestration.nodeStatus.dispatching': string
  'orchestration.nodeStatus.running': string
  'orchestration.nodeStatus.awaiting-input': string
  'orchestration.nodeStatus.verifying': string
  'orchestration.nodeStatus.succeeded': string
  'orchestration.nodeStatus.failed': string
  'orchestration.nodeStatus.cancelled': string
  'orchestration.nodeStatus.skipped': string
  'orchestration.nodeStatus.blocked': string
  'orchestration.role.planner': string
  'orchestration.role.coder': string
  'orchestration.role.reviewer': string
  'orchestration.role.observer': string
  'orchestration.role.custom': string
  'orchestration.acceptanceType.none': string
  'orchestration.acceptanceType.command': string
  'orchestration.acceptanceType.verdict': string
  'orchestration.reason.agent-unsupported': string
  'orchestration.reason.agent-not-ready': string
  'orchestration.reason.project-not-git': string
  'orchestration.reason.working-tree-dirty': string
  'orchestration.reason.project-trust-required': string
  'orchestration.reason.worktree-project-dirty': string
  'orchestration.reason.worktree-base-unsupported': string
  'orchestration.reason.upstream-conflict': string
  'orchestration.reason.bridge-offline': string
  'orchestration.reason.run-start-failed': string
  'orchestration.reason.send-failed': string
  'orchestration.reason.dispatch-unknown': string
  'orchestration.reason.status-unknown': string
  'orchestration.reason.task-timeout': string
  'orchestration.reason.agent-interrupted': string
  'orchestration.reason.permission-waiting': string
  'orchestration.reason.scope-violation': string
  'orchestration.reason.acceptance-failed': string
  'orchestration.reason.evidence-missing': string
  'orchestration.reason.plan-invalid': string
  'orchestration.reason.planner-failed': string
  'orchestration.reason.planner-invalid-json': string
  'orchestration.reason.quota-wait': string
  'orchestration.reason.budget-exceeded': string
  'orchestration.reason.deadlock-suspected': string
  'orchestration.reason.approval-required': string
  'orchestration.reason.dependency-failed': string
  'orchestration.reason.node-failed': string
  'orchestration.reason.run-ended': string
  'orchestration.reason.not-retryable': string
  'orchestration.reason.attempts-exhausted': string
  'orchestration.reason.force-attempt-failed': string
  'orchestration.reason.fork-sessions-exhausted': string
  'orchestration.reason.fork-unavailable': string
  'orchestration.reason.gate-missing': string
  'orchestration.reason.gate-timeout': string
  'orchestration.reason.checkpoint-disabled': string
  'orchestration.reason.checkpoint-missing': string
  'orchestration.reason.limits-invalid': string
  'orchestration.reason.scheduling-invalid': string
  'orchestration.reason.delete-not-allowed': string
  'orchestration.planError.unsupported-version': string
  'orchestration.planError.invalid-node-count': string
  'orchestration.planError.invalid-max-parallel': string
  'orchestration.planError.invalid-node-key': string
  'orchestration.planError.duplicate-node-key': string
  'orchestration.planError.invalid-max-attempts': string
  'orchestration.planError.invalid-write-scope': string
  'orchestration.planError.invalid-acceptance-command': string
  'orchestration.planError.invalid-acceptance-timeout': string
  'orchestration.planError.command-not-allowed': string
  'orchestration.planError.invalid-acceptance-cwd': string
  'orchestration.planError.readonly-role-write-scope': string
  'orchestration.planError.readonly-role-acceptance': string
  'orchestration.planError.self-dependency': string
  'orchestration.planError.unknown-dependency': string
  'orchestration.planError.dependency-cycle': string
  'orchestration.planError.agent-unsupported': string
  'orchestration.planError.planner-invalid-json': string
  'orchestration.planError.invalid-context-mode': string
  'orchestration.planError.invalid-limits': string
  'orchestration.planError.invalid-scheduling': string
  'orchestration.planError.workflow-unsupported': string
  'orchestration.event.created': string
  'orchestration.event.plan_saved': string
  'orchestration.event.plan_invalid': string
  'orchestration.event.planned': string
  'orchestration.event.approved': string
  'orchestration.event.started': string
  'orchestration.event.pausing': string
  'orchestration.event.paused': string
  'orchestration.event.resumed': string
  'orchestration.event.cancelling': string
  'orchestration.event.cancelled': string
  'orchestration.event.completed': string
  'orchestration.event.failed': string
  'orchestration.event.budget_exhausted': string
  'orchestration.event.budget_dimension': string
  'orchestration.event.node_ready': string
  'orchestration.event.attempts_exceeded_by_user': string
  'orchestration.event.dispatched': string
  'orchestration.event.node_running': string
  'orchestration.event.awaiting_input': string
  'orchestration.event.verifying': string
  'orchestration.event.node_succeeded': string
  'orchestration.event.node_failed': string
  'orchestration.event.node_cancelled': string
  'orchestration.event.node_skipped': string
  'orchestration.event.node_blocked': string
  'orchestration.event.retried': string
  'orchestration.event.retry_scheduled': string
  'orchestration.event.note': string
  'orchestration.event.retry_of': string
  'orchestration.event.projection_rebuilt': string
  'orchestration.event.wake_saturated': string
  'orchestration.event.wake_degraded': string
  'orchestration.event.worktree_created': string
  'orchestration.event.worktree_cleanup_pending': string
  'orchestration.event.worktree_cleaned': string
  'orchestration.event.worktree_merge_blocked': string
  'orchestration.event.handoff': string
  'orchestration.event.gate_opened': string
  'orchestration.event.gate_legacy_exempt': string
  'orchestration.event.gate_answered': string
  'orchestration.event.gate_expired': string
  'orchestration.event.gate_cancelled': string
  'orchestration.event.gate_policy_changed': string
  'orchestration.event.checkpoint_created': string
  'orchestration.event.limits_changed': string
  'orchestration.event.scheduling_changed': string
  'orchestration.event.scheduling_invalid_fallback': string
  'orchestration.event.lease_released': string
  'orchestration.event.starvation_boost': string
  'orchestration.event.fork_of': string
  'orchestration.event.session_resumed': string
  'orchestration.event.new_session': string
  'orchestration.action.approve': string
  'orchestration.action.start': string
  'orchestration.action.pause': string
  'orchestration.action.resume': string
  'orchestration.action.cancel': string
  'orchestration.action.retry-node': string
  'orchestration.action.skip-node': string
  'orchestration.action.replan': string
  'orchestration.action.edit-plan': string
  'orchestration.action.delete': string

  // ==================== Agent 智能体 / 编排 v2 ====================
  'orchestration.pool.title': string
  'orchestration.pool.subtitle': string
  'orchestration.pool.create': string
  'orchestration.pool.createTitle': string
  'orchestration.pool.editTitle': string
  'orchestration.pool.name': string
  'orchestration.pool.cli': string
  'orchestration.pool.cliNotInstalled': string
  'orchestration.pool.cliNoBridge': string
  'orchestration.pool.noBridgeTag': string
  'orchestration.pool.acpEnabled': string
  'orchestration.pool.acpEnabledHint': string
  'orchestration.pool.acpProbeFailed': string
  'orchestration.pool.acpToggleFailed': string
  'orchestration.pool.adapterMissing': string
  'orchestration.pool.adapterVersionMismatch': string
  'orchestration.pool.acpDisabled': string
  'orchestration.pool.adapterInstall': string
  'orchestration.pool.adapterInstalling': string
  'orchestration.pool.adapterInstalled': string
  'orchestration.pool.adapterInstallFailed': string
  'orchestration.pool.loginRequired': string
  'orchestration.pool.loginHint': string
  'orchestration.pool.adapterVersion': string
  'orchestration.pool.bridgeHint': string
  'orchestration.pool.model': string
  'orchestration.pool.modelPlaceholder': string
  'orchestration.pool.modelHelp': string
  'orchestration.pool.modelCustom': string
  'orchestration.pool.modelCatalogEmpty': string
  'orchestration.pool.thinking': string
  'orchestration.pool.thinkingDefault': string
  'orchestration.pool.thinkingUnsupported': string
  'orchestration.pool.thinkingChip': string
  'orchestration.pool.tags': string
  'orchestration.pool.specialties': string
  'orchestration.pool.listHelp': string
  'orchestration.pool.specialtiesHelp': string
  'orchestration.pool.description': string
  'orchestration.pool.descriptionHelp': string
  'orchestration.pool.enabled': string
  'orchestration.pool.disabled': string
  'orchestration.pool.disable': string
  'orchestration.pool.enable': string
  'orchestration.pool.edit': string
  'orchestration.pool.delete': string
  'orchestration.pool.save': string
  'orchestration.pool.saving': string
  'orchestration.pool.cancel': string
  'orchestration.pool.close': string
  'orchestration.pool.deleteChecking': string
  'orchestration.pool.deleteTitle': string
  'orchestration.pool.deleteConfirm': string
  'orchestration.pool.deleteBlockedTitle': string
  'orchestration.pool.deleteBlocked': string
  'orchestration.pool.deleteCheckFailed': string
  'orchestration.pool.emptyTitle': string
  'orchestration.pool.emptyHint': string
  'orchestration.pool.noCli': string
  'orchestration.pool.loading': string
  'orchestration.pool.loadFailed': string
  'orchestration.pool.saveFailed': string
  'orchestration.pool.requiredMissing': string
  'orchestration.pool.deleteFailed': string
  'orchestration.pool.optionsFailed': string
  'orchestration.pool.retry': string
  'orchestration.pool.error.profile-name-required': string
  'orchestration.pool.error.profile-name-invalid': string
  'orchestration.pool.error.profile-name-taken': string
  'orchestration.pool.error.profile-cli-unknown': string
  'orchestration.pool.error.profile-cli-not-installed': string
  'orchestration.pool.error.profile-model-invalid': string
  'orchestration.pool.error.profile-thinking-unsupported': string
  'orchestration.pool.error.profile-thinking-unknown': string
  'orchestration.pool.error.profile-tags-invalid': string
  'orchestration.pool.error.profile-specialties-invalid': string
  'orchestration.pool.error.profile-description-required': string
  'orchestration.pool.error.profile-description-invalid': string
  'orchestration.pool.error.profile-capacity': string
  'orchestration.pool.error.profile-not-found': string
  'orchestration.pool.error.profile-in-use': string
  'orchestration.pool.error.profile-invalid': string
  'orchestration.create.orchestrator': string
  'orchestration.create.orchestratorHint': string
  'orchestration.create.orchestratorRequired': string
  'orchestration.create.noOrchestrator': string
  'orchestration.create.requireApproval': string
  'orchestration.create.requireApprovalHint': string
  'orchestration.detail.orchestrator': string
  'orchestration.detail.noOrchestrator': string
  'orchestration.detail.requireApproval': string
  'orchestration.pool.cliNotInstalledHint': string
  'orchestration.detail.approvalOn': string
  'orchestration.detail.approvalOff': string
  'orchestration.detail.matchReason': string
  'orchestration.planEditor.nodeMatchReason': string
  'orchestration.planEditor.matchReasonPlaceholder': string
  'orchestration.agent.disabled': string
  'orchestration.agent.noBridge': string
  'orchestration.reason.agent-profile-failed': string
  'orchestration.reason.auto-start-failed': string
  'orchestration.planError.unknown-agent': string
  'orchestration.planError.agent-disabled': string

  'orchestration.tabs.list': string
  'orchestration.tabs.tasks': string
  'orchestration.tabs.pool': string
  'orchestration.tabs.label': string
  'orchestration.pool.refreshCli': string
  'orchestration.detail.generatePlan': string
  'orchestration.create.planFailed': string
  'orchestration.gate.inbox': string
  'orchestration.gate.empty': string
  'orchestration.gate.kind.permission': string
  'orchestration.gate.kind.question': string
  'orchestration.gate.kind.unknown': string
  'orchestration.gate.status.open': string
  'orchestration.gate.status.answered': string
  'orchestration.gate.status.expired': string
  'orchestration.gate.status.cancelled': string
  'orchestration.gate.reply.pending': string
  'orchestration.gate.reply.acknowledged': string
  'orchestration.gate.reply.unconfirmed': string
  'orchestration.gate.reply.failed': string
  'orchestration.gate.customAnswer': string
  'orchestration.gate.submit': string
  'orchestration.gate.policy': string
  'orchestration.gate.policyHint': string
  'orchestration.gate.policyConfirm': string
  'orchestration.gate.confirmYes': string
  'orchestration.gate.confirmCancel': string
  'orchestration.gate.policyValue.off': string
  'orchestration.gate.policyValue.readonly': string
  'orchestration.gate.policyValue.all': string
  'orchestration.checkpoint.title': string
  'orchestration.checkpoint.empty': string
  'orchestration.checkpoint.diff': string
  'orchestration.checkpoint.rollback': string
  'orchestration.checkpoint.rollbackConfirm': string
  'orchestration.checkpoint.confirmYes': string
  'orchestration.checkpoint.confirmCancel': string
  'orchestration.budget.title': string
  'orchestration.budget.dimension.wall': string
  'orchestration.budget.dimension.dispatches': string
  'orchestration.budget.dimension.node-timeout': string
  'orchestration.budget.dimension.parallel': string
  'orchestration.budget.dimension.fork-sessions': string
  'orchestration.budget.unit.s': string
  'orchestration.budget.unit.count': string
  'orchestration.explain.statusSource': string
  'orchestration.explain.nextDue': string
  'orchestration.explain.none': string
  'orchestration.explain.waitingOn': string
  'orchestration.explain.lastTransition': string
  'orchestration.explain.capabilities': string
  'orchestration.explain.decision': string
  'orchestration.wait.deps': string
  'orchestration.wait.quota': string
  'orchestration.wait.scope': string
  'orchestration.wait.gate': string
  'orchestration.wait.budget': string
  'orchestration.wait.worktree-limit': string
  'orchestration.wait.backoff': string
  'orchestration.wait.legacy-no-gate': string
  'orchestration.list.realtimeDegraded': string
  'orchestration.contextMode.fresh': string
  'orchestration.contextMode.fork': string
}
