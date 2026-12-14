/**
 * English messages. Typed against the Chinese table so a missing key fails to compile.
 */
import type { MessageTable } from './messages'

const en: MessageTable = {
  'news.view.today': 'Today',

  'news.view.saved': 'Saved',
  'news.view.ungrouped': 'Ungrouped',
  'news.view.allCircles': 'All',

  'news.toolbar.refresh': 'Refresh',
  'news.toolbar.refreshing': 'Refreshing',
  'news.toolbar.settings': 'Settings',
  'news.toolbar.close': 'Close',

  'news.toolbar.back': 'Back',
  'news.toolbar.search': 'Search',
  'news.toolbar.backToTop': 'Back to top',
  'news.pull.down': 'Pull down for fetch status and refresh',
  'news.pull.release': 'Release to refresh',
  'news.pull.failed': '{count} sources failed; details are in Settings',

  'news.crawling.title': 'Crawling websites for data',
  'news.crawling.hint': 'Please wait. The feed will update when fetching is complete.',

  'news.feed.todayHint': 'Last 24 hours, ranked by heat',
  'news.feed.circlesHint': 'Filtered by circle, ranked by heat',

  'news.feed.savedHint': 'Saved items, never cleaned up',
  'news.feed.cutoff': 'Data as of {time}',
  'news.feed.count': '{count} items',

  // ==================== Quota ====================
  'news.quota.title': 'Daily quota',
  'news.quota.newToday': '{count}/{limit} new today',
  'news.quota.dropped': '{count} dropped',
  'news.quota.droppedNote': 'Counted per fetch round: the same link is counted again on each retry',
  'news.quota.folded': '{count} more hidden',
  'news.quota.foldedCapped': ' (counted from the latest candidates)',
  'news.quota.truncated':
    'Candidates reached the fetch cap; counts cover the latest candidates only',
  'news.quota.savedCapped': 'More saved items than can be shown; only the latest are displayed',
  'news.quota.unavailable': 'Quota stats unavailable',
  'news.quota.readonlyHint': 'These limits are fixed in this version and cannot be edited here',
  'news.quota.limits': 'Today {today} · per circle {circle} · per source {source}',

  'news.feed.emptyToday.title': 'Nothing in the last 24 hours',
  'news.feed.emptyToday.body': 'Add a source, or refresh to fetch the latest.',
  'news.feed.emptyCircles.title': 'This circle is empty',
  'news.feed.emptyCircles.body': 'Attach sources to this circle, or switch to another one.',

  'news.feed.emptySaved.title': 'No saved items yet',
  'news.feed.emptySaved.body': 'Open an item and tap save to keep it here.',
  'news.feed.foldedEmptyTitle': 'Every visible item was hidden by the quota',
  'news.feed.foldedEmptyBody': 'Switch circles, or wait for the next fetch.',
  'news.feed.addSource': 'Add a source',

  'news.card.sources': '{count} sources',
  'news.card.unread': 'Unread',
  'news.card.experimental': 'Experimental',

  'news.detail.title': 'Item',
  'news.detail.summary': 'Summary',
  'news.detail.noSummary':
    'No summary for this item; open the original page in your system browser.',
  'news.detail.origins': 'Sources ({count})',
  'news.detail.copy': 'Copy link',
  'news.detail.openBrowser': 'Open in browser',
  'news.detail.favorite': 'Save',
  'news.detail.unfavorite': 'Unsave',
  'news.detail.markRead': 'Mark read',
  'news.detail.markUnread': 'Mark unread',
  'news.detail.openHint':
    'The article is not rendered in-app; open the original page in your system browser.',
  'news.detail.assistantFetch': 'Fetch via assistant',
  'news.detail.assistantUnavailable': 'The host assistant does not offer this capability yet',
  'news.detail.copyFallbackTitle': 'Copy failed. Select the link below manually.',
  'news.detail.copyFallbackClose': 'Got it',

  'news.settings.title': 'Settings',
  'news.settings.tab.sources': 'Sources',
  'news.settings.tab.circles': 'Circles',
  'news.settings.tab.ai': 'AI summary',
  'news.settings.tab.log': 'Fetch log',
  'news.settings.tab.data': 'Data',
  'news.settings.tab.about': 'About',

  'news.settings.sources.add': 'Add source',
  'news.settings.sources.edit': 'Edit',
  'news.settings.sources.empty': 'No sources yet. Add an RSS url to start.',
  'news.settings.sources.delete': 'Delete source',
  'news.settings.sources.deleteConfirm':
    'Delete "{name}"? Items that only came from it will disappear from the lists.',
  'news.settings.sources.enabled': 'Enabled',
  'news.settings.sources.disabled': 'Disabled',
  'news.settings.sources.weight': 'Weight',
  'news.settings.sources.circle': 'Circle',
  'news.settings.sources.neverFetched': 'Never fetched',
  'news.settings.sources.lastOk': 'Last success {time}',
  'news.settings.sources.nextRetry': 'Next retry {time}',
  'news.settings.sources.failing': 'Failed {count} times in a row',
  'news.settings.sources.failedTitle': 'Failing sources ({count})',
  'news.settings.sources.experimental': 'Experimental',
  'news.settings.sources.credentialMissing': 'Missing credentials',
  'news.settings.sources.retry': 'Retry now',
  'news.settings.sources.netAuthHint':
    'On mobile, a custom domain triggers a host authorization prompt the first time. If you decline, retry here — it is not an empty source.',
  'news.settings.sources.kind.rss': 'RSS / Atom',
  'news.settings.sources.kind.hn': 'Hacker News',
  'news.settings.sources.kind.reddit': 'Reddit listing',
  'news.settings.sources.kind.github-trending': 'GitHub Trending',
  'news.settings.sources.kind.youtube-rss': 'YouTube channel',
  'news.settings.sources.kind.x-graphql': 'X (experimental)',
  'news.settings.sources.kind.ig-graphql': 'Instagram (experimental)',
  'news.settings.sources.kind.html-list': 'Web list (built-in)',

  'news.settings.sourceForm.name': 'Name',
  'news.settings.sourceForm.url': 'URL',
  'news.settings.sourceForm.kind': 'Kind',
  'news.settings.sourceForm.weight': 'Weight (0.5 – 2.0)',
  'news.settings.sourceForm.circle': 'Circle',
  'news.settings.sourceForm.credential': 'Credential',
  'news.settings.sourceForm.save': 'Save',
  'news.settings.sourceForm.cancel': 'Cancel',
  'news.settings.sourceForm.nameRequired': 'Name is required',
  'news.settings.sourceForm.urlRequired': 'URL is required',
  'news.settings.sourceForm.invalidUrl': 'URL must be an absolute http(s) link',
  'news.settings.sourceForm.duplicateUrl': 'This url is already registered',
  'news.settings.sourceForm.authRequired': 'Experimental sources need a credential',
  'news.settings.sourceForm.youtubeHint': 'Use a /channel/UC… page or a feeds/videos.xml url',
  'news.settings.sourceForm.redditHint': 'Use r/subreddit or a full .json url',

  'news.settings.circles.add': 'New circle',
  'news.settings.circles.edit': 'Edit circle',
  'news.settings.circles.name': 'Name',
  'news.settings.circles.weight': 'Weight (0.5 – 2.0)',
  'news.settings.circles.sources': '{count} sources',
  'news.settings.circles.empty': 'No circles yet. Circles group interests and affect ranking.',
  'news.settings.circles.delete': 'Delete circle',
  'news.settings.circles.deleteConfirm':
    'Delete "{name}"? Its sources move to Ungrouped and items are kept.',
  'news.settings.circles.nameRequired': 'Circle name is required',
  'news.settings.circles.duplicate': 'A circle with this name already exists',

  // ==================== Weight stepper ====================
  'news.settings.weight.increase': 'Increase weight',
  'news.settings.weight.decrease': 'Decrease weight',

  'news.settings.credentials.title': 'Credentials (experimental sources)',
  'news.settings.credentials.add': 'Add credential',
  'news.settings.credentials.edit': 'Edit credential',
  'news.settings.credentials.label': 'Label',
  'news.settings.credentials.cookie': 'Cookie',
  'news.settings.credentials.bearer': 'Bearer token',
  'news.settings.credentials.csrf': 'CSRF token (optional)',
  'news.settings.credentials.secretRequired': 'Provide a cookie or a bearer token',
  'news.settings.credentials.masked': 'Saved: {mask}',
  'news.settings.credentials.plaintext':
    'Credentials are stored in plain text on this device (the host has no keyring). They never reach logs, error messages or exports.',
  'news.settings.credentials.delete': 'Delete credential',
  'news.settings.credentials.deleteConfirm':
    'Delete credential "{label}"? Sources using it will report missing credentials.',

  'news.settings.ai.enabled': 'Enable AI summary',
  'news.settings.ai.baseUrl': 'Endpoint (OpenAI-compatible)',
  'news.settings.ai.model': 'Model',
  'news.settings.ai.apiKey': 'API key',
  'news.settings.ai.keySaved': 'Saved: {mask}',
  'news.settings.ai.keyHint': 'Leave empty to keep the saved key',
  'news.settings.ai.plaintext':
    'The API key is stored in plain text on this device (no keyring). Logs only record its length.',
  'news.settings.ai.save': 'Save settings',
  'news.settings.ai.saved': 'Saved',
  'news.settings.ai.summarizeToday': 'Summarize the top 20 today',
  'news.settings.ai.summarizing': 'Summarizing {done}/{total}',
  'news.settings.ai.disabled': 'AI summary is off: no requests are made',
  'news.settings.ai.configureFirst': 'Configure endpoint, model and key first',
  'news.settings.ai.result': '{ok} succeeded, {failed} failed',
  'news.settings.ai.itemResult': '{name}: {result}',

  'news.settings.log.title': 'Last 200 fetch records',
  'news.settings.log.empty': 'No fetch records yet.',
  'news.settings.log.source': 'Source',
  'news.settings.log.time': 'Time',
  'news.settings.log.duration': 'Took',
  'news.settings.log.items': 'Items',
  'news.settings.log.result': 'Result',
  'news.settings.log.ok': 'ok',
  'news.settings.log.failed': 'failed',

  'news.settings.data.export': 'Export JSON',
  'news.settings.data.exportHint':
    'Exports sources, circles, read and saved state. Credentials and the AI key are excluded.',
  'news.settings.data.exported': 'Export generated — download or copy it',
  'news.settings.data.download': 'Download file',
  'news.settings.data.copy': 'Copy JSON',
  'news.settings.data.summary': '{sources} sources · {circles} circles',

  'news.settings.refresh.title': 'Auto refresh',
  'news.settings.refresh.hint':
    'On app open, returning to the foreground, or pull-to-refresh, only sources whose last success is older than the selected interval are crawled. Manual refresh is not throttled by it.',
  'news.settings.refresh.minutes': '{count} min',
  'news.settings.refresh.hours': '{hours} h',

  'news.settings.autostart.title': 'Start with the host',
  'news.settings.autostart.on': 'On',
  'news.settings.autostart.off': 'Off',
  'news.settings.autostart.unknown': 'Managed by the host',
  'news.settings.autostart.pathDesktop': 'Home → System apps → news → Autostart',
  'news.settings.autostart.pathMobile': 'App details → Autostart',
  'news.settings.autostart.note':
    'This screen is read-only. Use the path above in the host. After enabling and restarting the host, scheduled fetches continue without the UI being open.',

  'news.settings.about.version': 'Version {version}',
  'news.settings.about.updateTitle': 'Version update',
  'news.settings.about.differencesTitle': 'Desktop vs mobile',
  'news.settings.about.differences':
    'Desktop: refreshes on the configured interval (15 minutes by default) while active, and copies links through the system clipboard. Mobile: no host timer, so refresh happens on open, on returning to foreground and on pull-to-refresh; copying uses the browser clipboard with a selectable fallback.',
  'news.settings.about.noNotifications':
    'v1 sends no system notifications and does not embed the original page.',


  'news.banner.failed': '{count} sources failed to fetch',
  'news.banner.openSettings': 'Review sources',
  'news.banner.blocked': 'Refreshed too recently, try again shortly',
  'news.banner.deferred': '{count} more sources will refresh later',

  'news.error.loadFeed': 'Failed to load the list: {detail}',
  'news.error.net.denied': 'This domain is not authorized',
  'news.error.net.failed': 'Network unreachable',
  'news.error.http.status': 'The source returned an HTTP error',
  'news.error.auth.expired': 'Sign-in expired',
  'news.error.parse.no_feed': 'Not a recognizable feed',
  'news.error.parse.unexpected_shape': 'The source structure may have changed',
  'news.error.rate.limited': 'Rate limited',
  'news.error.ai.auth': 'AI endpoint rejected the key',
  'news.error.ai.failed': 'AI request failed',
  'news.error.ai.disabled': 'AI summary is off',
  'news.error.assistant.fetch-unavailable': 'The host assistant does not offer this capability',
  'news.error.invalid.argument': 'Invalid arguments',
  'news.error.source.unavailable': 'Source is missing or disabled',
  'news.error.port.unsupported': 'Not supported on this platform',
  'news.error.storage.failed': 'Local storage failed',
  'news.error.clock.unavailable': 'Current time is unavailable',
  'news.error.refresh.debounced': 'Refreshed too recently, try again shortly',
  'news.error.unknown': 'Unknown error',

  'news.toast.copied': 'Link copied',
  'news.toast.copyFailed': 'Copy failed, select the link manually',
  'news.toast.openedBrowser': 'Opened in your system browser',
  'news.toast.openBrowserFailed': 'Could not open the system browser; copy the link manually',
  'news.toast.refreshed': 'Refresh done: {newItems} new',
  'news.toast.refreshedPartial': 'Refreshed: {newItems} new, {deferred} sources pending',

  'news.toast.saved': 'Saved',
  'news.toast.deleted': 'Deleted',
  'news.toast.aiDone': 'Summary done: {ok} succeeded',
  'news.toast.sourceDisabled': 'Source disabled',

  'news.relative.justNow': 'just now',
  'news.relative.minutes': '{count} min ago',
  'news.relative.hours': '{count} h ago',
  'news.relative.days': '{count} d ago',

  'news.preview.title': 'News',
  'news.preview.empty': 'Nothing yet',
}

export default en
