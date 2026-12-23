
const en = {
  // ==================== 占位页（骨架阶段） ====================
  'assistant.title': 'Nest AI 助手',
  'assistant.subtitle': 'System personal assistant · skeleton (placeholder page)',

  // Command wiring check state (placeholder page runs assistant.ping once on mount)
  'assistant.state.idle': 'Command wiring check pending',
  'assistant.state.running': 'Verifying command wiring…',
  'assistant.state.ok': 'Command wiring OK',
  'assistant.state.error': 'Command wiring check failed',

  // ping result line
  'assistant.result': 'Connected to {appId}',

  // ==================== Local encryption ====================
  'assistant.crypto.errorRuntime': 'Failed to prepare local encryption. Reopen Nest and try again.',
  'assistant.crypto.errorPlatform': 'This host does not provide the crypto capability required for local encryption; update the host and try again.',
  'assistant.crypto.errorNotRunning': 'The Nest plugin is not running. Reopen Nest and try again.',
  'assistant.crypto.errorUnknown': 'Operation failed',

  // ==================== Conversation (ticket 08) ====================
  'assistant.chat.empty': 'Say something to start, or configure a provider in settings first.',
  'assistant.chat.placeholder': 'Message Nest…',
  'assistant.chat.inputLabel': 'Message input',
  'assistant.chat.send': 'Send',
  'assistant.chat.stop': 'Stop',
  'assistant.chat.retry': 'Retry',
  'assistant.chat.thinking': 'Thinking',
  'assistant.chat.error': 'Request failed',
  'assistant.chat.stopped': 'Generation stopped',
  'assistant.chat.newConversation': 'New conversation',
  'assistant.chat.newTask': 'New task',
  'assistant.chat.toggleSidebar': 'Conversations',
  'assistant.float.title': 'Nest AI 助手',
  'assistant.float.open': 'Open Nest AI 助手',
  'assistant.float.close': 'Close panel',
  'assistant.float.expand': 'Expand to full page',
  'assistant.float.drag': 'Move panel (arrow keys move)',
  'assistant.float.moved': 'Panel position updated',

  'assistant.chat.taskTitle': 'Task',
  'assistant.chat.defaultCompanion': 'Default companion conversation (cannot be archived)',
  'assistant.chat.archived': 'Archived',
  'assistant.chat.archive': 'Archive',
  'assistant.chat.restore': 'Restore',
  'assistant.chat.rename': 'Rename',

  // ==================== Settings (ticket 08) ====================
  'assistant.settings.title': 'Settings',
  'assistant.settings.close': 'Close',
  'assistant.settings.providers': 'Model providers',
  'assistant.settings.apiStyle': 'API style',
  'assistant.settings.styleOpenai': 'OpenAI-compatible',
  'assistant.settings.styleAnthropic': 'Anthropic',
  'assistant.settings.styleGemini': 'Gemini',
  'assistant.settings.addProvider': 'Add provider',
  'assistant.settings.presets': 'Start from a preset',
  'assistant.settings.editProvider': 'Edit provider',
  'assistant.settings.edit': 'Edit',
  'assistant.settings.delete': 'Delete',
  'assistant.settings.save': 'Save',
  'assistant.settings.cancel': 'Cancel',
  'assistant.settings.name': 'Name',
  'assistant.settings.baseUrl': 'Base URL',
  'assistant.settings.model': 'Model',
  'assistant.settings.apiKey': 'API key',
  'assistant.settings.keySet': 'Key set',
  'assistant.settings.keyMissing': 'No key set',
  'assistant.settings.keyLeaveBlank': 'Leave blank to keep unchanged',
  'assistant.settings.setDefault': 'Set as default',
  'assistant.settings.default': 'Default',
  'assistant.settings.noProviders': 'No provider yet — add one before chatting.',
  'assistant.settings.fieldsRequired': 'Name, base URL and model are all required',
  'assistant.settings.saving': 'Saving…',
  'assistant.settings.saveFailed': 'Could not save provider settings. Try again.',
  'assistant.settings.privacyHint':
    'Conversations are sent to your chosen provider. Keys are generated locally and never uploaded.',

  // ==================== Provider share / import ====================
  'assistant.settings.shareTitle': 'Share to mobile',
  'assistant.settings.shareHint':
    'Generate a provider QR code for the mobile Nest assistant to scan; no shared network required.',
  'assistant.settings.shareSavedHint':
    'The QR code uses the saved default provider. Save changes before sharing.',
  'assistant.settings.shareAction': 'Share to mobile',
  'assistant.settings.shareRisk':
    'The QR code contains the provider API key. Scan it only on your own phone in a private place; do not cast the screen or let others photograph it.',
  'assistant.settings.shareConfirm': 'Show QR code',
  'assistant.settings.shareCancel': 'Cancel',
  'assistant.settings.shareClose': 'Close QR code',
  'assistant.settings.shareExpires': 'The QR code hides automatically in {seconds} seconds',
  'assistant.settings.shareNoProvider': 'No provider to share yet. Add and save one first.',
  'assistant.settings.shareKeyIncluded': 'Included and saved on import',
  'assistant.settings.shareKeyMissing': 'Not set; enter it manually after import',
  'assistant.settings.shareErrorGeneric': 'Could not create the share QR code: {message}',
  'assistant.settings.shareRenderFailed': 'Could not draw the QR code. Try again.',
  'assistant.settings.importTitle': 'Import from desktop',
  'assistant.settings.importHint':
    'Scan the QR code from the desktop Nest settings page to import a provider and its API key.',
  'assistant.settings.importScan': 'Scan to import',
  'assistant.settings.importScanTitle': 'Scan desktop configuration',
  'assistant.settings.importScanClose': 'Close',
  'assistant.settings.importScanRetry': 'Retry',
  'assistant.settings.importScanHint':
    'Place the QR code from the desktop Nest settings page inside the frame.',
  'assistant.settings.importScanHintSlow': 'No QR code yet. Move closer or adjust the angle.',
  'assistant.settings.importScanPermission':
    'Camera access is unavailable. Allow camera permission in system settings.',
  'assistant.settings.importScanFailed': 'The camera is unavailable. Check the device and retry.',
  'assistant.settings.importScanInvalid':
    'This is not a valid Nest configuration QR code. Keep scanning.',
  'assistant.settings.importScanVersion':
    'This QR code is newer than the app. Update the mobile Nest assistant.',
  'assistant.settings.importPreviewTitle': 'Confirm import',
  'assistant.settings.importOverwriteHint':
    'Importing overwrites the provider with the same ID and sets it as default.',
  'assistant.settings.importConfirm': 'Import and set default',
  'assistant.settings.importImporting': 'Importing…',
  'assistant.settings.importCancel': 'Cancel',
  'assistant.settings.importImported': 'Provider configuration imported from desktop.',
  'assistant.settings.importKeyIncluded': 'Included and saved on import',
  'assistant.settings.importKeyMissing': 'Not included; enter it manually',
  'assistant.settings.importErrorGeneric': 'Import failed: {message}',

  // ==================== Host settings module ====================
  'assistant.settingsPanel.loading': 'Loading Nest settings…',
  'assistant.settingsPanel.providersHint':
    'Provider keys live in the local encrypted vault. The UI only shows whether a key is set; it never reads it back.',
  'assistant.settingsPanel.general': 'Chat and interface',
  'assistant.settingsPanel.motion': 'Interface motion',
  'assistant.settingsPanel.motionDesc':
    'Float-ball and message animations. Turning it off degrades immediately.',
  'assistant.settingsPanel.contextLimit': 'History context messages',
  'assistant.settingsPanel.contextLimitDesc':
    'Recent messages restored with a new conversation (1–200, applies to the next conversation).',
  'assistant.settingsPanel.summaryThreshold': 'Summary threshold',
  'assistant.settingsPanel.summaryThresholdDesc':
    'Summarize context once a conversation exceeds this many messages (1–500, next conversation).',
  'assistant.settingsPanel.invalidNumber': 'Enter an integer within the allowed range.',
  'assistant.settingsPanel.saved': 'Saved. It applies to the next conversation.',
  'assistant.settingsPanel.overlayHint':
    'The global float ball is controlled by the host settings toggle. This panel only covers app settings.',

  // ==================== Memory management (ticket 12) ====================
  'assistant.memory.title': 'Memory',
  'assistant.memory.subtitle':
    'Everything Nest remembers lives here: viewable, editable, deletable — nothing works in the dark.',
  'assistant.memory.memorySwitch': 'Memory',
  'assistant.memory.extractSwitch': 'Auto-extract each turn',
  'assistant.memory.switchHint':
    'When memory is off, nothing is written and nothing is retrieved; existing data is kept, and the model neither reads nor writes memory.',
  'assistant.memory.tabConfirmed': 'Confirmed',
  'assistant.memory.tabPending': 'Pending',
  'assistant.memory.tabRejected': 'Rejected',
  'assistant.memory.filterAll': 'All scopes',
  'assistant.memory.scopeGlobal': 'Global',
  'assistant.memory.scopeApp': 'App',
  'assistant.memory.scopeConversation': 'Conversation',
  'assistant.memory.filterApp': 'Filter by app (app-scope id)',
  'assistant.memory.inboxHint':
    'Pending inbox: things Nest wants to remember but that are not confirmed by you yet. Only confirmed items become long-term memory.',
  'assistant.memory.key': 'Key',
  'assistant.memory.save': 'Save',
  'assistant.memory.confirm': 'Confirm',
  'assistant.memory.reject': 'Reject',
  'assistant.memory.rejectedHint': 'Rejected — it will not be revived by later extraction.',
  'assistant.memory.delete': 'Delete',
  'assistant.memory.edit': 'Edit',
  'assistant.memory.source': 'Source',
  'assistant.memory.sourceUnknown': 'Unknown source',
  'assistant.memory.empty': 'No memories here yet.',
  'assistant.memory.clearAll': 'Clear all memories',
  'assistant.memory.clearConfirm': 'Click again to confirm clearing all memories (irreversible)',
  'assistant.memory.clearDone': 'Cleared {count} memories',
  'assistant.memory.enabledOn': 'Memory enabled',
  'assistant.memory.enabledOff': 'Memory disabled (data kept)',
  'assistant.memory.savedHint': 'Saved',

  // ==================== Tool runtime (ticket 13) ====================
  'assistant.tool.running': 'Running',
  'assistant.tool.awaiting': 'Awaiting confirmation',
  'assistant.tool.done': 'Done',
  'assistant.tool.error': 'Failed',
  'assistant.tool.rejected': 'Rejected',
  'assistant.tool.stopped': 'Stopped',
  'assistant.tool.args': 'Args',
  'assistant.tool.result': 'Result',
  'assistant.tool.confirmPrompt': '"{label}" needs your confirmation before it runs',
  'assistant.tool.confirmAgain': 'High-risk action: please confirm again (impact scope below)',
  'assistant.tool.impact': 'Impact',
  'assistant.tool.confirm': 'Approve',
  'assistant.tool.reject': 'Reject',
  'assistant.tool.risk.read': 'Read',
  'assistant.tool.risk.ui': 'UI',
  'assistant.tool.risk.write': 'Write',
  'assistant.tool.risk.danger': 'Danger',

  // ==================== Audit (ticket 13) ====================
  'assistant.audit.title': 'Audit',
  'assistant.audit.subtitle':
    'One row per tool call: tool, target app, risk and decision. Digests only — never raw arguments or results.',
  'assistant.audit.command': 'Command',
  'assistant.audit.risk': 'Risk',
  'assistant.audit.decisionAllowed': 'Allowed',
  'assistant.audit.decisionDenied': 'Denied',
  'assistant.audit.empty': 'No tool calls recorded yet.',
  'assistant.audit.clear': 'Clear audit',
  'assistant.audit.clearConfirm': 'Click again to confirm clearing all audit records',
  'assistant.audit.clearDone': 'Audit cleared',
  // ==================== First-run non-human declaration (ticket 11) ====================
  'assistant.notice.title': 'About Nest',
  'assistant.notice.body':
    'Nest is a system-level personal assistant: it is software, not a person — no body, no feelings, no consciousness. It does not replace real human relationships or professional help. It can keep you company, listen, and help you drive other apps on your device. You can turn it off anytime in settings.',
  'assistant.notice.dismiss': 'Got it',

  'assistant.memory.chip': 'Memory',
  'assistant.memory.injectTitle': 'Memories included this turn',
  'assistant.memory.injectHint':
    'These memories are sent with this request to the model. View or delete them in the memory page.',
  'assistant.memory.notice': 'Memory was not extracted this turn',

  // ==================== Attachments (desktop enhancement) ====================
  'assistant.chat.attach': 'Attach files',
  'assistant.chat.attachmentRemove': 'Remove attachment',
  'assistant.chat.attachRejectTooLarge': 'exceeds the 2 MB limit',
  'assistant.chat.attachRejectUnreadable': 'not readable as text (possibly binary)',
  'assistant.chat.attachRejectEmpty': 'empty file',
  'assistant.chat.attachRejectTooMany': 'beyond the per-send limit',

  // ==================== Voice input (desktop enhancement) ====================
  'assistant.voice.start': 'Start voice input',
  'assistant.voice.stop': 'Stop and transcribe',
  'assistant.voice.cancel': 'Cancel voice input',
  'assistant.voice.retryRecognition': 'Retry recognition',
  'assistant.voice.error.fallback': 'Voice input failed',
  'assistant.voice.error.noSpeech':
    'No speech detected. Move closer to the microphone and try again.',
  'assistant.voice.error.alreadyRecording': 'Already recording.',
  'assistant.voice.error.notRecording': 'No active recording.',
  'assistant.voice.error.serviceNotReady':
    'Speech service is not ready: check its model or channel configuration.',
  'assistant.voice.error.serviceUnavailable': 'Speech service is not responding. Try again later.',
  'assistant.voice.error.resultTimeout': 'Recognition timed out. Retry or record again.',
  'assistant.voice.error.jobFailed': 'Recognition failed. Recognized text has been kept.',
  'assistant.voice.error.waitUnsupported':
    'Host timer is unavailable; voice input is disabled here.',
  'assistant.voice.error.notRetryable': 'This failure has no reusable audio cache.',
  'assistant.voice.error.replayUnavailable': 'Audio cache is no longer available. Record again.',
  'assistant.voice.error.kind.authFailed':
    'Speech service authentication failed. Check credentials.',
  'assistant.voice.error.kind.rateLimited': 'Speech service quota reached. Try again later.',
  'assistant.voice.error.kind.network': 'Network error: the recognition service is unreachable.',
  'assistant.voice.error.kind.providerError':
    'Recognition provider returned an error. Try again later.',
  'assistant.voice.error.kind.protocolMismatch':
    'Recognition protocol mismatch. Update the speech service configuration.',
  'assistant.voice.error.kind.providerNotConfigured':
    'Recognition channel is not configured. Set it up in the speech service first.',
  'assistant.voice.error.kind.clockUnavailable':
    'Host clock is unavailable; recognition could not be finalized.',
  'assistant.voice.error.kind.captureNotRunning': 'Capture session ended. Record again.',
  'assistant.settings.export': "Export data",
  'assistant.settings.exportHint': "Export conversation metadata, confirmed memories and audit summaries (API keys are not exported).",
  'assistant.settings.exportSaved': "Exported to: {path}",
  'assistant.settings.exportCancelled': "Export cancelled.",
  'assistant.settings.exportFailed': "Export failed: {message}",
  'assistant.settings.clearData': "Clear all data",
  'assistant.settings.clearDataConfirm': "Click again to confirm clearing all data (the local key is kept)",
  'assistant.settings.clearDataDone': "All business data cleared",
  'assistant.settings.clearDataFailed': "Clear failed: {message}",
  'assistant.memory.loading': "Loading…",
  'assistant.voice.micPermission': "Microphone permission is required. Allow it in system settings.",
  'assistant.voice.micUnavailable': "No available microphone was found.",
  'assistant.voice.micUnsupported': "Microphone recording is not supported here.",
  'assistant.voice.micFailed': "Microphone recording failed. Try again.",
  "assistant.settings.dataManagement": "Data management",
  "assistant.settings.exportPanelUnavailable": "File export is available in the main chat screen's settings drawer (the settings panel contribution has no file-save capability).",
  "assistant.settings.importPasteLabel": "Paste share link",
  "assistant.settings.importPastePlaceholder": "Paste a wasmnest://assistant-provider/... link",
  "assistant.settings.importParse": "Parse link",
  "assistant.settings.importPasteInvalid": "This is not a valid provider share link.",
  "assistant.settings.importScanUnavailable": "Camera scanning is not available on this host yet. Paste the share link to import.",
  "assistant.voice.error.micPermission": "Microphone permission is required. Allow Nest to use the microphone in system settings.",
  "assistant.voice.error.micUnavailable": "No available microphone was found.",
  "assistant.voice.error.micUnsupported": "Microphone recording is not supported here.",
  "assistant.voice.error.micFailed": "Microphone recording failed. Try again.",
};

export type MessageSchema = typeof en;

export default en;
