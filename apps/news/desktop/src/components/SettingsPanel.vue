<template>
  <section class="news-settings" data-news-settings data-testid="news-settings">
    <header class="news-settings-head">
      <button
        ref="backRef"
        type="button"
        class="news-settings-back"
        data-news-settings-back
        data-testid="news-settings-back"
        @click="emit('close')"
      >
        <svg
          class="news-settings-back-ic"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="m15 18-6-6 6-6" />
        </svg>
        {{ t('news.toolbar.back') }}
      </button>
      <h2>{{ t('news.settings.title') }}</h2>
    </header>

    <nav
      class="news-tabs"
      role="tablist"
      aria-orientation="vertical"
      :aria-label="t('news.settings.title')"
    >
      <button
        v-for="item in TABS"
        :key="item"
        type="button"
        role="tab"
        :aria-selected="tab === item"
        :class="{ on: tab === item }"
        :data-news-tab="item"
        :data-testid="`news-settings-tab-${item}`"
        @click="selectTab(item)"
      >
        {{ t(`news.settings.tab.${item}`) }}
      </button>
    </nav>

    <div ref="scrollEl" class="news-settings-body">
      <p v-if="error" class="news-error" role="alert" data-news-settings-error>{{ error }}</p>

      <!-- ==================== 源 ==================== -->
      <section
        v-if="tab === 'sources'"
        data-news-pane="sources"
        data-testid="news-settings-pane-sources"
      >
        <div class="news-section-head">
          <h3>{{ t('news.settings.tab.sources') }}</h3>
          <button
            type="button"
            class="news-primary"
            data-news-add-source
            data-testid="news-add-source"
            @click="openSourceDraft(blankSourceDraft())"
          >
            {{ t('news.settings.sources.add') }}
          </button>
        </div>

        <SourceDialog
          :draft="sourceDraft"
          :circles="circleList"
          :credentials="credentialList"
          :busy="busy"
          :existing-urls="existingUrls"
          @submit="saveSource"
          @cancel="sourceDraft = null"
        />

        <p v-if="!sourceList.length" class="news-empty">
          <b>{{ t('news.settings.sources.empty') }}</b>
        </p>

        <ul class="news-list" data-news-source-list data-testid="news-source-list">
          <li
            v-for="source in sourceList"
            :key="source.id"
            class="news-list-row"
            :class="{ failing: source.state.failCount >= 3, muted: !source.enabled }"
            :data-news-source="source.id"
            :data-news-failing="source.state.failCount >= 3"
            :data-news-enabled="source.enabled"
            :data-testid="`news-source-${source.id}`"
          >
            <div class="news-list-main">
              <span class="news-list-title">
                {{ source.name }}
                <span v-if="source.experimental" class="news-tag" data-news-source-experimental>
                  {{ t('news.settings.sources.experimental') }}
                </span>
                <span v-if="!source.enabled" class="news-tag">
                  {{ t('news.settings.sources.disabled') }}
                </span>
              </span>
              <span class="news-list-sub">
                {{ t(`news.settings.sources.kind.${source.kind}`) }}
                · {{ t('news.settings.sources.weight') }} {{ weightLabel(source.weight) }} ·
                {{ circleName(source.circleId) }}
              </span>
              <span class="news-list-status">
                <template v-if="source.state.lastFetchAt">
                  {{
                    t('news.settings.sources.lastOk', {
                      time: stampLabel(source.state.lastOkAt ?? 0),
                    })
                  }}
                </template>
                <template v-else>{{ t('news.settings.sources.neverFetched') }}</template>
                <template v-if="source.state.nextRetryAt && source.state.nextRetryAt > now">
                  ·
                  {{
                    t('news.settings.sources.nextRetry', {
                      time: stampLabel(source.state.nextRetryAt),
                    })
                  }}
                </template>
                <template v-if="source.state.failCount >= 3">
                  · {{ t('news.settings.sources.failing', { count: source.state.failCount }) }}
                </template>
                <template v-if="source.experimental && !source.hasCredential">
                  · {{ t('news.settings.sources.credentialMissing') }}
                </template>
              </span>
              <details
                v-if="source.state.lastErrorKind"
                class="news-list-error"
                data-news-source-error
                :data-testid="`news-source-error-${source.id}`"
                :title="source.state.lastErrorDetail ?? ''"
              >
                <summary>{{ errorKindText(t, source.state.lastErrorKind) }}</summary>
                <p v-if="source.state.lastErrorDetail" class="news-list-error-detail">
                  {{ source.state.lastErrorDetail }}
                </p>
              </details>
            </div>
            <div class="news-list-actions">
              <button
                type="button"
                class="news-link-btn"
                data-news-source-retry
                :data-testid="`news-source-retry-${source.id}`"
                :disabled="busy"
                @click="retry(source.id)"
              >
                {{ t('news.settings.sources.retry') }}
              </button>
              <button
                type="button"
                class="news-link-btn"
                data-news-source-edit
                :data-testid="`news-source-edit-${source.id}`"
                :disabled="busy"
                @click="openSourceDraft(draftOf(source))"
              >
                {{ t('news.settings.sources.edit') }}
              </button>
              <button
                type="button"
                class="news-link-btn"
                data-news-source-toggle
                :data-testid="`news-source-toggle-${source.id}`"
                :disabled="busy"
                @click="toggleSource(source)"
              >
                {{
                  source.enabled
                    ? t('news.settings.sources.disabled')
                    : t('news.settings.sources.enabled')
                }}
              </button>
              <button
                type="button"
                class="news-link-btn danger"
                data-news-source-delete
                :data-testid="`news-source-delete-${source.id}`"
                :disabled="busy"
                @click="removeSource(source)"
              >
                {{ t('news.settings.sources.delete') }}
              </button>
            </div>
          </li>
        </ul>

        <section class="news-subsection">
          <div class="news-section-head">
            <h3>{{ t('news.settings.credentials.title') }}</h3>
            <button
              type="button"
              class="news-link-btn"
              data-news-add-credential
              data-testid="news-add-credential"
              @click="credentialDraft = { kind: 'x-graphql', label: '' }"
            >
              {{ t('news.settings.credentials.add') }}
            </button>
          </div>
          <CredentialForm
            v-if="credentialDraft"
            :draft="credentialDraft"
            :busy="busy"
            @submit="submitCredential"
            @cancel="credentialDraft = null"
          />
          <ul v-if="credentialList.length" class="news-list" data-testid="news-credential-list">
            <li
              v-for="credential in credentialList"
              :key="credential.id"
              class="news-list-row"
              :data-news-credential="credential.id"
              :data-testid="`news-credential-${credential.id}`"
            >
              <div class="news-list-main">
                <span class="news-list-title">{{ credential.label }}</span>
                <span class="news-list-sub">
                  {{ t(`news.settings.sources.kind.${credential.kind}`) }} ·
                  {{
                    t('news.settings.credentials.masked', {
                      mask: `···${credential.tail} (${credential.len})`,
                    })
                  }}
                </span>
              </div>
              <div class="news-list-actions">
                <button
                  type="button"
                  class="news-link-btn danger"
                  data-news-credential-delete
                  :data-testid="`news-credential-delete-${credential.id}`"
                  :disabled="busy"
                  @click="removeCredential(credential.id, credential.label)"
                >
                  {{ t('news.settings.credentials.delete') }}
                </button>
              </div>
            </li>
          </ul>
          <p class="news-note">{{ t('news.settings.credentials.plaintext') }}</p>
        </section>
      </section>

      <!-- ==================== 圈子 ==================== -->
      <section
        v-else-if="tab === 'circles'"
        data-news-pane="circles"
        data-testid="news-settings-pane-circles"
      >
        <div class="news-section-head">
          <h3>{{ t('news.settings.tab.circles') }}</h3>
          <button
            type="button"
            class="news-primary"
            data-news-add-circle
            data-testid="news-add-circle"
            @click="circleDraft = { name: '', weight: 1 }"
          >
            {{ t('news.settings.circles.add') }}
          </button>
        </div>

        <CircleDialog
          :draft="circleDraft"
          :existing-names="circleList.map((circle) => circle.name)"
          :busy="busy"
          @submit="saveCircle"
          @cancel="circleDraft = null"
        />

        <p v-if="!circleList.length" class="news-empty">
          <b>{{ t('news.settings.circles.empty') }}</b>
        </p>

        <ul class="news-list" data-news-circle-list data-testid="news-circle-list">
          <li
            v-for="circle in circleList"
            :key="circle.id"
            class="news-list-row"
            :data-news-circle="circle.id"
            :data-testid="`news-circle-row-${circle.id}`"
          >
            <div class="news-list-main">
              <span class="news-list-title">{{ circle.name }}</span>
              <span class="news-list-sub">
                {{ t('news.settings.circles.sources', { count: circle.sourceCount }) }} ·
                {{ t('news.settings.circles.weight') }} {{ weightLabel(circle.weight) }}
              </span>
            </div>
            <div class="news-list-actions">
              <button
                type="button"
                class="news-link-btn"
                data-news-circle-edit
                :data-testid="`news-circle-edit-${circle.id}`"
                @click="circleDraft = { id: circle.id, name: circle.name, weight: circle.weight }"
              >
                {{ t('news.settings.circles.edit') }}
              </button>
              <button
                type="button"
                class="news-link-btn danger"
                data-news-circle-delete
                :data-testid="`news-circle-delete-${circle.id}`"
                :disabled="busy"
                @click="removeCircle(circle.id, circle.name)"
              >
                {{ t('news.settings.circles.delete') }}
              </button>
            </div>
          </li>
        </ul>
      </section>

      <!-- ==================== AI ==================== -->
      <section v-else-if="tab === 'ai'" data-news-pane="ai" data-testid="news-settings-pane-ai">
        <div class="news-form-grid">
          <label class="news-field news-field-wide checkbox">
            <input
              v-model="aiEnabled"
              type="checkbox"
              data-news-ai-enabled
              data-testid="news-ai-enabled"
            />
            <span>{{ t('news.settings.ai.enabled') }}</span>
          </label>
          <label class="news-field news-field-wide">
            <span>{{ t('news.settings.ai.baseUrl') }}</span>
            <input
              v-model="aiBaseUrl"
              type="url"
              spellcheck="false"
              placeholder="https://api.openai.com"
              data-news-ai-base-url
              data-testid="news-ai-base-url"
            />
          </label>
          <label class="news-field">
            <span>{{ t('news.settings.ai.model') }}</span>
            <input
              v-model="aiModel"
              type="text"
              spellcheck="false"
              data-news-ai-model
              data-testid="news-ai-model"
            />
          </label>
          <label class="news-field">
            <span>{{ t('news.settings.ai.apiKey') }}</span>
            <input
              v-model="aiApiKey"
              type="password"
              autocomplete="off"
              spellcheck="false"
              :placeholder="keyMask"
              data-news-ai-key
              data-testid="news-ai-key"
            />
            <small>{{ t('news.settings.ai.keyHint') }}</small>
          </label>
        </div>
        <p class="news-note">{{ t('news.settings.ai.plaintext') }}</p>
        <p v-if="!aiEnabled" class="news-note" data-news-ai-disabled data-testid="news-ai-disabled">
          {{ t('news.settings.ai.disabled') }}
        </p>
        <div class="news-form-actions">
          <button
            type="button"
            class="news-primary"
            data-news-ai-save
            data-testid="news-ai-save"
            :disabled="busy"
            @click="submitAi"
          >
            {{ t('news.settings.ai.save') }}
          </button>
          <button
            type="button"
            class="news-link-btn"
            data-news-ai-summarize
            data-testid="news-ai-summarize"
            :disabled="busy || !aiEnabled || !!aiProgress"
            @click="summarizeToday"
          >
            {{ t('news.settings.ai.summarizeToday') }}
          </button>
          <span
            v-if="aiProgress"
            class="news-note"
            data-news-ai-progress
            data-testid="news-ai-progress"
          >
            {{
              t('news.settings.ai.summarizing', {
                done: aiProgress.done,
                total: aiProgress.total,
              })
            }}
          </span>
        </div>
        <p v-if="aiResult" class="news-note" data-news-ai-result data-testid="news-ai-result">
          {{ aiResult }}
        </p>
      </section>

      <!-- ==================== 抓取记录 ==================== -->
      <section v-else-if="tab === 'log'" data-news-pane="log" data-testid="news-settings-pane-log">
        <div class="news-section-head">
          <h3>{{ t('news.settings.log.title') }}</h3>
          <button
            type="button"
            class="news-link-btn"
            data-testid="news-log-refresh"
            @click="loadLog()"
          >
            {{ t('news.toolbar.refresh') }}
          </button>
        </div>
        <p v-if="!logEntries.length" class="news-empty" data-testid="news-log-empty">
          <b>{{ t('news.settings.log.empty') }}</b>
        </p>
        <table v-else class="news-table" data-news-log-table data-testid="news-log-table">
          <thead>
            <tr>
              <th>{{ t('news.settings.log.time') }}</th>
              <th>{{ t('news.settings.log.source') }}</th>
              <th>{{ t('news.settings.log.items') }}</th>
              <th>{{ t('news.settings.log.duration') }}</th>
              <th>{{ t('news.settings.log.result') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="entry in logEntries"
              :key="entry.id"
              :class="{ failing: !entry.ok }"
              :data-testid="`news-log-row-${entry.id}`"
            >
              <td class="numeric">{{ stampLabel(entry.startedAt) }}</td>
              <td>{{ entry.sourceName }}</td>
              <td class="numeric">{{ entry.itemCount ?? 0 }}</td>
              <td class="numeric">{{ durationLabel(entry.durationMs) }}</td>
              <td>
                <template v-if="entry.ok">{{ t('news.settings.log.ok') }}</template>
                <template v-else>
                  {{ entry.httpStatus ? `HTTP ${entry.httpStatus} · ` : ''
                  }}{{ errorKindText(t, entry.errorKind) }}
                </template>
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <!-- ==================== 数据 ==================== -->
      <section
        v-else-if="tab === 'data'"
        data-news-pane="data"
        data-testid="news-settings-pane-data"
      >
        <header class="news-pane-head">
          <h3>{{ t('news.settings.data.title') }}</h3>
          <p>{{ t('news.settings.data.subtitle') }}</p>
        </header>

        <fieldset
          class="news-card news-refresh"
          data-news-refresh-interval
          data-testid="news-refresh-interval"
        >
          <legend class="news-refresh-legend">{{ t('news.settings.refresh.title') }}</legend>
          <p class="news-note news-refresh-hint">{{ t('news.settings.refresh.hint') }}</p>
          <div class="news-refresh-options">
            <label
              v-for="minutes in REFRESH_INTERVAL_OPTIONS"
              :key="minutes"
              class="news-refresh-option"
            >
              <input
                type="radio"
                name="news-refresh-interval"
                :value="minutes"
                :checked="refreshInterval === minutes"
                :disabled="busy"
                :data-news-refresh-interval-option="minutes"
                :data-testid="`news-refresh-interval-${minutes}`"
                @change="changeRefreshInterval(minutes)"
              />
              <span>{{ intervalLabel(minutes) }}</span>
            </label>
          </div>
        </fieldset>

        <form
          class="news-card"
          data-news-quota-settings
          data-testid="news-quota-settings"
          @submit.prevent="submitQuota"
        >
          <div class="news-card-head">
            <h4>{{ t('news.settings.quota.title') }}</h4>
            <span
              v-if="props.quotaStatus"
              class="news-card-meta"
              data-news-quota-settings-count
            >
              {{
                t('news.quota.newToday', {
                  count: props.quotaStatus.newToday,
                  limit: props.quotaStatus.ingestLimit,
                })
              }}
              ·
              {{ t('news.quota.dropped', { count: props.quotaStatus.droppedToday }) }}
            </span>
          </div>
          <p
            v-if="props.quotaStatusError"
            class="news-note"
            role="status"
            data-news-quota-settings-unavailable
          >
            {{ t('news.quota.unavailable') }}
          </p>
          <p class="news-note">{{ t('news.settings.quota.hint') }}</p>

          <div class="news-quota-groups">
            <fieldset class="news-quota-group">
              <legend>{{ t('news.settings.quota.ingestTitle') }}</legend>
              <label class="news-field news-quota-field">
                <span>{{ t('news.settings.quota.ingestDaily') }}</span>
                <input
                  v-model.number="quotaDraft.ingestDailyLimit"
                  type="number"
                  inputmode="numeric"
                  step="1"
                  required
                  :min="QUOTA_FIELD_RANGES.ingestDailyLimit.min"
                  :max="QUOTA_FIELD_RANGES.ingestDailyLimit.max"
                  data-news-quota-ingest
                  data-testid="news-quota-ingestDailyLimit"
                />
                <small>
                  {{ t('news.settings.quota.ingestHint') }} ·
                  {{ quotaRangeLabel('ingestDailyLimit') }}
                </small>
              </label>
            </fieldset>

            <fieldset class="news-quota-group">
              <legend>{{ t('news.settings.quota.displayTitle') }}</legend>
              <div class="news-quota-grid">
                <label
                  v-for="field in QUOTA_DISPLAY_FIELDS"
                  :key="field"
                  class="news-field news-quota-field"
                >
                  <span>{{ t(QUOTA_FIELD_LABEL_KEYS[field]) }}</span>
                  <input
                    v-model.number="quotaDraft[field]"
                    type="number"
                    inputmode="numeric"
                    step="1"
                    required
                    :min="QUOTA_FIELD_RANGES[field].min"
                    :max="QUOTA_FIELD_RANGES[field].max"
                    :data-testid="`news-quota-${field}`"
                  />
                  <small>{{ quotaRangeLabel(field) }}</small>
                </label>
              </div>
            </fieldset>
          </div>

          <p
            v-if="quotaError"
            class="news-field-error"
            role="alert"
            data-news-quota-error
            data-testid="news-quota-error"
          >
            {{ quotaError }}
          </p>
          <div class="news-form-actions">
            <button
              type="submit"
              class="news-primary"
              data-news-quota-save
              data-testid="news-quota-save"
              :disabled="busy"
            >
              {{ t('news.settings.quota.save') }}
            </button>
            <button
              type="button"
              class="news-link-btn"
              data-news-quota-reset
              data-testid="news-quota-reset"
              :disabled="busy"
              @click="resetQuotaDraft"
            >
              {{ t('news.settings.quota.reset') }}
            </button>
          </div>
        </form>

        <section class="news-card" data-news-reader-settings data-testid="news-reader-settings">
          <h3>{{ t('news.settings.reader.title') }}</h3>
          <p
            v-if="props.readerSettingsWarning"
            class="news-note"
            role="status"
            data-news-reader-settings-warning
            data-testid="news-reader-settings-warning"
          >
            {{ t('news.reader.settingsLoadFailed') }}
          </p>
          <label class="news-field news-field-wide checkbox">
            <input
              :checked="props.readerEnabled"
              type="checkbox"
              data-news-reader-enabled
              data-testid="news-reader-enabled"
              :disabled="busy"
              @change="toggleReader($event)"
            />
            <span>{{ t('news.settings.reader.enabled') }}</span>
          </label>
          <p class="news-note">{{ t('news.settings.reader.hint') }}</p>
          <p class="news-note" data-news-reader-usage data-testid="news-reader-usage">
            {{
              t('news.settings.reader.usage', {
                cachedCount: readerStats?.cachedCount ?? 0,
                archivedCount: readerStats?.archivedCount ?? 0,
              })
            }}
            ·
            {{
              t('news.settings.reader.bytes', {
                bytes: bytesLabel(
                  (readerStats?.cachedBytes ?? 0) + (readerStats?.archivedBytes ?? 0),
                ),
              })
            }}
          </p>
          <div class="news-form-actions">
            <button
              type="button"
              class="news-link-btn"
              data-news-reader-clear-cache
              data-testid="news-reader-clear-cache"
              :disabled="busy"
              @click="requestClear('unarchived')"
            >
              {{ t('news.settings.reader.clearCache') }}
            </button>
            <button
              type="button"
              class="news-link-btn"
              data-news-reader-clear-all
              data-testid="news-reader-clear-all"
              :disabled="busy"
              @click="requestClear('all')"
            >
              {{ t('news.settings.reader.clearAll') }}
            </button>
          </div>
          <div
            v-if="pendingClear"
            class="news-form-actions"
            data-news-reader-clear-confirm
            data-testid="news-reader-clear-confirm"
          >
            <span class="news-note">
              {{
                t(
                  pendingClear === 'all'
                    ? 'news.settings.reader.clearAllConfirm'
                    : 'news.settings.reader.clearCacheConfirm',
                )
              }}
            </span>
            <button
              type="button"
              class="news-primary"
              data-testid="news-reader-clear-confirm-yes"
              :disabled="busy"
              @click="confirmClear"
            >
              {{ t('news.settings.reader.confirm') }}
            </button>
            <button
              type="button"
              class="news-link-btn"
              data-testid="news-reader-clear-confirm-no"
              :disabled="busy"
              @click="pendingClear = null"
            >
              {{ t('news.settings.reader.cancel') }}
            </button>
          </div>
        </section>

        <section class="news-card">
          <h3>{{ t('news.settings.autostart.title') }}</h3>
          <p class="news-autostart" data-news-autostart data-testid="news-autostart">
            <b>{{ autostartLabel }}</b>
          </p>
          <p class="news-note">{{ t('news.settings.autostart.pathDesktop') }}</p>
          <p class="news-note">{{ t('news.settings.autostart.note') }}</p>
        </section>

        <section class="news-card">
          <h3>{{ t('news.settings.data.export') }}</h3>
          <p class="news-note">{{ t('news.settings.data.exportHint') }}</p>
          <p class="news-note">
            {{
              t('news.settings.data.summary', {
                sources: sourceList.length,
                circles: circleList.length,
              })
            }}
          </p>
          <div class="news-form-actions">
            <button
              type="button"
              class="news-primary"
              data-news-export
              data-testid="news-export"
              :disabled="busy"
              @click="exportData"
            >
              {{ t('news.settings.data.export') }}
            </button>
            <button
              v-if="exportedJson"
              type="button"
              class="news-link-btn"
              data-news-export-download
              data-testid="news-export-download"
              @click="downloadExport"
            >
              {{ t('news.settings.data.download') }}
            </button>
            <button
              v-if="exportedJson"
              type="button"
              class="news-link-btn"
              data-news-export-copy
              data-testid="news-export-copy"
              @click="copyExport"
            >
              {{ t('news.settings.data.copy') }}
            </button>
          </div>
          <textarea
            v-if="exportedJson"
            class="news-export-box"
            readonly
            :value="exportedJson"
            data-news-export-json
            data-testid="news-export-json"
          ></textarea>
        </section>
      </section>

      <!-- ==================== 关于 ==================== -->
      <section v-else data-news-pane="about" data-testid="news-settings-pane-about">
        <div class="news-about-hero">
          <span class="news-about-logo" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.6"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2Z" />
              <path d="M4 22a2 2 0 0 1-2-2v-9c0-1.1.9-2 2-2h2" />
              <path d="M18 14h-8" />
              <path d="M15 18h-5" />
              <path d="M10 6h8v4h-8V6Z" />
            </svg>
          </span>
          <div class="news-about-title">
            <h3>{{ t('news.settings.about.name') }}</h3>
            <p>{{ t('news.settings.about.tagline') }}</p>
          </div>
          <span
            class="news-about-version"
            data-news-about-version
            data-testid="news-about-version"
          >
            {{ t('news.settings.about.version', { version }) }}
          </span>
        </div>

        <div class="news-about-grid">
          <section class="news-card">
            <h4>{{ t('news.settings.about.featuresTitle') }}</h4>
            <ul class="news-about-list">
              <li>{{ t('news.settings.about.featureFeeds') }}</li>
              <li>{{ t('news.settings.about.featureSources') }}</li>
              <li>{{ t('news.settings.about.featureReader') }}</li>
              <li>{{ t('news.settings.about.featureAi') }}</li>
            </ul>
          </section>

          <section class="news-card">
            <h4>{{ t('news.settings.about.platformsTitle') }}</h4>
            <dl class="news-about-facts">
              <div>
                <dt>{{ t('news.settings.about.platformDesktopName') }}</dt>
                <dd>{{ t('news.settings.about.platformDesktop') }}</dd>
              </div>
              <div>
                <dt>{{ t('news.settings.about.platformMobileName') }}</dt>
                <dd>{{ t('news.settings.about.platformMobile') }}</dd>
              </div>
            </dl>
          </section>

          <section class="news-card">
            <h4>{{ t('news.settings.about.dataTitle') }}</h4>
            <p class="news-note">{{ t('news.settings.about.dataBody') }}</p>
            <p class="news-note">{{ t('news.settings.about.noNotifications') }}</p>
          </section>

          <section class="news-card">
            <h4>{{ t('news.settings.about.buildTitle') }}</h4>
            <dl class="news-about-facts">
              <div>
                <dt>{{ t('news.settings.about.appId') }}</dt>
                <dd><code>com.wasmnest.news</code></dd>
              </div>
              <div>
                <dt>{{ t('news.settings.about.versionLabel') }}</dt>
                <dd>{{ version }}</dd>
              </div>
            </dl>
          </section>
        </div>
      </section>
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * 设置页：源 / 圈子 / 凭据 / AI / 抓取记录 / 数据 / 关于。
 *
 * 所有写操作走后端命令；写成功后 `emit('changed')`，由父组件重拉列表与排序。
 */
import { computed, inject, onMounted, ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { NewsSource } from '../types'
import type { CircleDraft, CredentialDraft, SourceDraft } from '../composables/useSettings'
import { useSettings } from '../composables/useSettings'
import {
  DEFAULT_QUOTA_SETTINGS,
  DEFAULT_REFRESH_INTERVAL_MINUTES,
  QUOTA_FIELD_RANGES,
  REFRESH_INTERVAL_OPTIONS,
  type QuotaField,
  type QuotaSettings,
  type QuotaStatus,
} from '../types'
import { durationLabel, stampLabel, weightLabel } from '../utils/format'
import { errorKindText, parseError } from '../utils/errors'
import SourceDialog from './SourceDialog.vue'
import CircleDialog from './CircleDialog.vue'
import CredentialForm from './CredentialForm.vue'

const props = defineProps<{
  version: string
  readerEnabled: boolean
  readerSettingsWarning?: string | null
  quotaStatus?: QuotaStatus | null
  quotaStatusError?: string | null
  invokeHost?: <T = unknown>(command: string, args?: Record<string, unknown>) => Promise<T>
}>()
const emit = defineEmits<{ close: []; changed: []; toast: [text: string] }>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>) => context.i18n.t(key, params)

const TABS = ['sources', 'circles', 'ai', 'log', 'data', 'about'] as const
type Tab = (typeof TABS)[number]
const tab = ref<Tab>('sources')
const now = ref(Date.now())
const scrollEl = ref<HTMLElement | null>(null)
const backRef = ref<HTMLButtonElement | null>(null)

function focusBack(): void {
  backRef.value?.focus()
}

defineExpose({ scrollEl, focusBack })

// 控制器解构到顶层：模板里的 ref 由 Vue 自动解包，避免嵌套 ref 的读写歧义
const {
  sources: sourceList,
  circles: circleList,
  credentials: credentialList,
  settings: aiSettings,
  log: logEntries,
  readerStats,
  busy,
  error,
  autostart: autostartState,
  aiProgress,
  loadAll,
  loadLog,
  addSource,
  updateSource,
  deleteSource,
  retrySource,
  addCircle,
  updateCircle,
  deleteCircle,
  saveCredential,
  deleteCredential,
  saveAi,
  saveReaderEnabled,
  saveRefreshInterval,
  saveQuota,
  clearReaderCache,
  summarize,
  exportJson,
  loadAutostart,
} = useSettings(context, props.invokeHost)

const sourceDraft = ref<SourceDraft | null>(null)
const circleDraft = ref<CircleDraft | null>(null)
const credentialDraft = ref<CredentialDraft | null>(null)

const aiEnabled = ref(false)
const aiBaseUrl = ref('')
const aiModel = ref('')
const aiApiKey = ref('')
const aiResult = ref('')
const exportedJson = ref('')
const refreshInterval = ref(DEFAULT_REFRESH_INTERVAL_MINUTES)
const quotaDraft = ref<QuotaSettings>({ ...DEFAULT_QUOTA_SETTINGS })
const quotaError = ref<string | null>(null)

const QUOTA_DISPLAY_FIELDS: QuotaField[] = [
  'todayTotalLimit',
  'perCircleLimit',
  'perSourceLimit',
]
const QUOTA_FIELD_LABEL_KEYS: Record<QuotaField, string> = {
  ingestDailyLimit: 'news.settings.quota.ingestDaily',
  todayTotalLimit: 'news.settings.quota.todayTotal',
  perCircleLimit: 'news.settings.quota.perCircle',
  perSourceLimit: 'news.settings.quota.perSource',
}

const pendingClear = ref<'unarchived' | 'all' | null>(null)

function bytesLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

const existingUrls = computed(() => sourceList.value.map((source) => source.url))
const keyMask = computed(() => {
  const current = aiSettings.value
  if (!current || !current.aiApiKeyLen) return ''
  return `···${current.aiApiKeyTail} (${current.aiApiKeyLen})`
})
const autostartLabel = computed(() => {
  const state = autostartState.value
  if (!state.readable) return t('news.settings.autostart.unknown')
  return state.enabled ? t('news.settings.autostart.on') : t('news.settings.autostart.off')
})

function selectTab(next: Tab): void {
  tab.value = next
}

function blankSourceDraft(): SourceDraft {
  return { name: '', kind: 'rss', url: '', circleId: null, weight: 1, enabled: true }
}

function draftOf(source: NewsSource): SourceDraft {
  return {
    id: source.id,
    name: source.name,
    kind: source.kind,
    url: source.url,
    circleId: source.circleId ?? null,
    weight: source.weight,
    enabled: source.enabled,
    authId: source.authId ?? null,
  }
}

function circleName(circleId: string | undefined): string {
  if (!circleId) return t('news.view.ungrouped')
  return circleList.value.find((circle) => circle.id === circleId)?.name ?? t('news.view.ungrouped')
}

function report(e: unknown): void {
  const parsed = parseError(e)
  emit(
    'toast',
    parsed.detail
      ? `${t(`news.error.${parsed.code}`)}（${parsed.detail}）`
      : t(`news.error.${parsed.code}`),
  )
}

function openSourceDraft(draft: SourceDraft): void {
  sourceDraft.value = draft
}

async function saveSource(draft: SourceDraft): Promise<void> {
  try {
    if (draft.id) await updateSource(draft)
    else await addSource(draft)
    sourceDraft.value = null
    emit('changed')
    emit('toast', t('news.toast.saved'))
  } catch (e) {
    report(e)
  }
}

async function toggleSource(source: NewsSource): Promise<void> {
  try {
    await updateSource({
      ...draftOf(source),
      enabled: !source.enabled,
    })
    emit('changed')
  } catch (e) {
    report(e)
  }
}

async function removeSource(source: NewsSource): Promise<void> {
  if (!window.confirm(t('news.settings.sources.deleteConfirm', { name: source.name }))) return
  try {
    await deleteSource(source.id)
    emit('changed')
    emit('toast', t('news.toast.deleted'))
  } catch (e) {
    report(e)
  }
}

async function retry(sourceId: string): Promise<void> {
  try {
    const result = await retrySource(sourceId)
    emit('changed')
    if (result.ok) {
      emit('toast', t('news.toast.refreshed', { newItems: result.newItems }))
    } else if (result.errorKind) {
      emit('toast', errorKindText(t, result.errorKind))
    } else if (result.skipped) {
      emit('toast', t(`news.error.refresh.debounced`))
    }
  } catch (e) {
    report(e)
  }
}

async function saveCircle(draft: CircleDraft): Promise<void> {
  try {
    if (draft.id) await updateCircle(draft.id, draft.name, draft.weight)
    else await addCircle(draft.name, draft.weight)
    circleDraft.value = null
    emit('changed')
    emit('toast', t('news.toast.saved'))
  } catch (e) {
    report(e)
  }
}

async function removeCircle(id: string, name: string): Promise<void> {
  if (!window.confirm(t('news.settings.circles.deleteConfirm', { name }))) return
  try {
    await deleteCircle(id)
    emit('changed')
    emit('toast', t('news.toast.deleted'))
  } catch (e) {
    report(e)
  }
}

async function submitCredential(draft: CredentialDraft): Promise<void> {
  try {
    await saveCredential(draft)
    credentialDraft.value = null
    emit('changed')
    emit('toast', t('news.toast.saved'))
  } catch (e) {
    report(e)
  }
}

async function removeCredential(id: string, label: string): Promise<void> {
  if (!window.confirm(t('news.settings.credentials.deleteConfirm', { label }))) return
  try {
    await deleteCredential(id)
    emit('changed')
    emit('toast', t('news.toast.deleted'))
  } catch (e) {
    report(e)
  }
}

async function toggleReader(event: Event): Promise<void> {
  const target = event.target as HTMLInputElement
  const next = target.checked
  try {
    await saveReaderEnabled(next)
    emit('changed')
    emit('toast', t('news.toast.saved'))
  } catch (e) {
    target.checked = props.readerEnabled
    report(e)
  }
}

function intervalLabel(minutes: number): string {
  return minutes < 60
    ? t('news.settings.refresh.minutes', { count: minutes })
    : t('news.settings.refresh.hours', { hours: minutes / 60 })
}

/** 单选组的受控写：先本地置位，保存失败回滚到旧档位。 */
async function changeRefreshInterval(minutes: number): Promise<void> {
  const previous = refreshInterval.value
  refreshInterval.value = minutes
  try {
    await saveRefreshInterval(minutes)
    refreshInterval.value = aiSettings.value?.refreshIntervalMinutes ?? previous
    emit('changed')
    emit('toast', t('news.toast.saved'))
  } catch (e) {
    refreshInterval.value = previous
    report(e)
  }
}

function quotaRangeLabel(field: QuotaField): string {
  return t('news.settings.quota.range', QUOTA_FIELD_RANGES[field])
}

function readQuotaDraft(): QuotaSettings {
  return {
    ingestDailyLimit: Math.trunc(Number(quotaDraft.value.ingestDailyLimit)),
    todayTotalLimit: Math.trunc(Number(quotaDraft.value.todayTotalLimit)),
    perCircleLimit: Math.trunc(Number(quotaDraft.value.perCircleLimit)),
    perSourceLimit: Math.trunc(Number(quotaDraft.value.perSourceLimit)),

  }
}

function quotaValidationMessage(field: QuotaField): string {
  const { min, max } = QUOTA_FIELD_RANGES[field]
  return t('news.settings.quota.invalid', {
    field: t(QUOTA_FIELD_LABEL_KEYS[field]),
    min,
    max,
  })
}

async function submitQuota(): Promise<void> {
  quotaError.value = null
  const quota = readQuotaDraft()
  const fields = Object.keys(QUOTA_FIELD_RANGES) as QuotaField[]
  for (const field of fields) {
    const { min, max } = QUOTA_FIELD_RANGES[field]
    if (!Number.isInteger(quota[field]) || quota[field] < min || quota[field] > max) {
      quotaError.value = quotaValidationMessage(field)
      return
    }
  }
  try {
    await saveQuota(quota)
    quotaDraft.value = { ...quota }
    emit('changed')
    emit('toast', t('news.settings.quota.saved'))
  } catch (e) {
    report(e)
  }
}

function resetQuotaDraft(): void {
  quotaDraft.value = { ...DEFAULT_QUOTA_SETTINGS }
  quotaError.value = null
}

function requestClear(mode: 'unarchived' | 'all'): void {
  pendingClear.value = mode
}

async function confirmClear(): Promise<void> {
  const mode = pendingClear.value
  if (!mode) return
  pendingClear.value = null
  try {
    const result = await clearReaderCache(mode)
    emit(
      'toast',
      t('news.settings.reader.cleared', {
        count: result.removed,
        bytes: bytesLabel(result.bytes),
      }),
    )
  } catch (e) {
    report(e)
  }
}

async function submitAi(): Promise<void> {
  try {
    await saveAi({
      aiEnabled: aiEnabled.value,
      aiBaseUrl: aiBaseUrl.value,
      aiModel: aiModel.value,
      aiApiKey: aiApiKey.value || undefined,
    })
    aiApiKey.value = ''
    emit('toast', t('news.settings.ai.saved'))
  } catch (e) {
    report(e)
  }
}

async function summarizeToday(): Promise<void> {
  aiResult.value = ''
  try {
    const feed = (await context.commands.execute('news.list-feed', {
      view: 'today',
      nowMs: Date.now(),
    })) as { items: Array<{ id: string }> }
    const ids = feed.items.slice(0, 20).map((item) => item.id)
    const result = await summarize(ids)
    aiResult.value = t('news.settings.ai.result', {
      ok: result.okCount,
      failed: result.failedCount,
    })
    emit('changed')
  } catch (e) {
    report(e)
  }
}

async function exportData(): Promise<void> {
  try {
    exportedJson.value = await exportJson()
    emit('toast', t('news.settings.data.exported'))
  } catch (e) {
    report(e)
  }
}

/** 下载走浏览器 Blob（不碰文件原语）；失败时上面的文本框仍可复制。 */
function downloadExport(): void {
  if (!exportedJson.value) return
  try {
    const blob = new Blob([exportedJson.value], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'news-export.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch {
    emit('toast', t('news.toast.copyFailed'))
  }
}

async function copyExport(): Promise<void> {
  try {
    await navigator.clipboard.writeText(exportedJson.value)
    emit('toast', t('news.toast.copied'))
  } catch {
    emit('toast', t('news.toast.copyFailed'))
  }
}

onMounted(async () => {
  now.value = Date.now()
  await loadAll()
  const current = aiSettings.value
  if (current) {
    aiEnabled.value = current.aiEnabled
    aiBaseUrl.value = current.aiBaseUrl
    aiModel.value = current.aiModel
    refreshInterval.value =
      current.refreshIntervalMinutes ?? DEFAULT_REFRESH_INTERVAL_MINUTES
    quotaDraft.value = { ...DEFAULT_QUOTA_SETTINGS, ...(current.quota ?? {}) }
  }
  await loadAutostart()
})
</script>

<style scoped>
/* 页头通栏，页签在左列、内容在右列：网格直接铺在外层，
   不需要再包一层布局容器 */
.news-settings {
  position: relative;
  display: grid;
  grid-template-columns: 168px minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  height: 100%;
  min-height: 0;
}
.news-settings-head {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  gap: 14px;
  height: 52px;
  padding: 0 24px;
  /* 与顶栏同一块面（--bg-sidebar）：设置页头与页签是同一层，不再各压一条横线 */
  background: var(--bg-sidebar);
  border-bottom: 0;
}
.news-settings-head h2 {
  margin: 0;
  font-size: var(--font-size-h2, 15px);
  font-weight: 600;
}
.news-settings-back {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 32px;
  padding: 0 8px 0 4px;
  border: 0;
  border-radius: var(--radius-button, 8px);
  background: none;
  color: var(--text-secondary);
  font-size: var(--font-size-body, 13px);
  cursor: pointer;
}
.news-settings-back:hover {
  color: var(--text-primary);
}
.news-settings-back:focus-visible {
  outline: 2px solid var(--color-info);
  outline-offset: 2px;
}
.news-settings-back-ic {
  width: 16px;
  height: 16px;
}
/* 竖排页签：整列可滚动，选中态用底色 + 左侧竖条，
   不靠颜色单独区分 */
.news-tabs {
  grid-column: 1;
  grid-row: 2;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 16px 12px;
  overflow-y: auto;
  background: var(--bg-sidebar);
}
.news-tabs button {
  position: relative;
  width: 100%;
  height: 34px;
  border: 0;
  border-radius: var(--radius-button, 8px);
  background: none;
  padding: 0 10px;
  color: var(--text-secondary);
  font-size: var(--font-size-body, 13px);
  font-weight: 500;
  text-align: start;
  cursor: pointer;
}
.news-tabs button:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}
.news-tabs button.on {
  background: var(--bg-hover);
  color: var(--text-primary);
  font-weight: 600;
}
.news-tabs button.on::before {
  content: '';
  position: absolute;
  inset-inline-start: 0;
  inset-block: 7px;
  width: 2px;
  border-radius: 1px;
  background: var(--color-info);
}
.news-settings-body {
  grid-column: 2;
  grid-row: 2;
  min-height: 0;
  overflow: auto;
  padding: 20px 24px 48px;
}
/* 内容区限宽后整体居中：设置项按行阅读，过宽的行长会拖垮扫读 */
.news-settings-body > * {
  max-width: 760px;
  margin-inline: auto;
}
/* ==================== 数据页：卡片式分区 ==================== */
.news-pane-head {
  margin: 0 0 14px;
}
.news-pane-head h3 {
  margin: 0;
  font-size: var(--font-size-h2, 15px);
  font-weight: 600;
  color: var(--text-primary);
}
.news-pane-head p {
  margin: 4px 0 0;
  font-size: var(--font-size-label, 12px);
  line-height: 1.7;
  color: var(--text-tertiary);
}
.news-card {
  min-inline-size: 0;
  margin: 0;
  padding: 16px 18px;
  border: 0;
  border-radius: var(--radius-card, 12px);
  background: var(--bg-card);
}
.news-pane-head + .news-card,
.news-card + .news-card {
  margin-top: 12px;
}
.news-card h3,
.news-card h4 {
  margin: 0;
  font-size: var(--font-size-body, 13px);
  font-weight: 600;
  color: var(--text-primary);
}
.news-card-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px 16px;
  flex-wrap: wrap;
}
.news-card-meta {
  font-size: var(--font-size-label, 12px);
  color: var(--text-tertiary);
  font-variant-numeric: tabular-nums;
}
.news-quota-groups {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-top: 12px;
}
.news-quota-group {
  min-inline-size: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.news-quota-group legend {
  margin-bottom: 8px;
  padding: 0;
  font-size: var(--font-size-label, 12px);
  font-weight: 600;
  color: var(--text-secondary);
}
.news-quota-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 16px;
}
.news-quota-field input {
  max-width: 200px;
}
.news-field-error {
  margin: 12px 0 0;
  font-size: var(--font-size-label, 12px);
  color: var(--color-danger-ink);
}
/* ==================== 关于页 ==================== */
.news-about-hero {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 22px 24px;
  border-radius: var(--radius-card, 12px);
  background: var(--bg-card);
}
.news-about-logo {
  display: grid;
  place-items: center;
  flex: none;
  width: 52px;
  height: 52px;
  border-radius: 14px;
  background: var(--bg-hover);
  color: var(--color-info);
}
.news-about-logo svg {
  width: 26px;
  height: 26px;
}
.news-about-title {
  min-width: 0;
}
.news-about-title h3 {
  margin: 0;
  font-size: var(--font-size-h2, 16px);
  font-weight: 600;
}
.news-about-title p {
  margin: 4px 0 0;
  font-size: var(--font-size-label, 12px);
  line-height: 1.7;
  color: var(--text-tertiary);
}
.news-about-version {
  flex: none;
  margin-inline-start: auto;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--bg-hover);
  font-size: var(--font-size-tag, 11px);
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.news-about-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin-top: 12px;
}
.news-about-grid .news-card {
  margin: 0;
}
.news-about-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
}
.news-about-list li {
  position: relative;
  padding-inline-start: 14px;
  font-size: var(--font-size-label, 12px);
  line-height: 1.7;
  color: var(--text-tertiary);
}
.news-about-list li::before {
  content: '';
  position: absolute;
  inset-inline-start: 0;
  top: 0.62em;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--color-info);
}
.news-about-facts {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 10px 0 0;
}
.news-about-facts div {
  display: flex;
  align-items: baseline;
  gap: 10px;
}
.news-about-facts dt {
  flex: none;
  width: 4.5em;
  font-size: var(--font-size-label, 12px);
  font-weight: 600;
  color: var(--text-secondary);
}
.news-about-facts dd {
  margin: 0;
  font-size: var(--font-size-label, 12px);
  line-height: 1.7;
  color: var(--text-tertiary);
}
.news-about-facts code {
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: var(--font-size-tag, 11px);
  color: var(--text-secondary);
}
.news-section-head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 4px 0 10px;
}
.news-section-head h3,
.news-subsection h3 {
  margin: 0;
  font-size: var(--font-size-body, 13px);
  font-weight: 600;
  color: var(--text-primary);
}
.news-section-head .news-primary,
.news-section-head .news-link-btn {
  margin-inline-start: auto;
}
.news-subsection {
  margin-top: 26px;
  padding-top: 8px;
  border-top: 0;
}
/* 刷新间隔：原生 radio 保留浏览器焦点环与读屏语义，样式只做排版 */
.news-refresh {
  margin-inline: 0;
  border: 0;
  padding: 16px 18px;
}
.news-refresh-legend {
  padding: 0;
  font-size: var(--font-size-body, 13px);
  font-weight: 600;
  color: var(--text-primary);
}
.news-refresh-hint {
  margin-top: 6px;
}
.news-refresh-options {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 18px;
  margin-top: 10px;
}
.news-refresh-option {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  font-size: var(--font-size-body, 13px);
  color: var(--text-secondary);
  cursor: pointer;
}
.news-refresh-option input[type='radio'] {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--color-primary);
  cursor: pointer;
}
.news-primary {
  height: 34px;
  padding: 0 16px;
  border: 0;
  border-radius: var(--radius-button, 8px);
  background: var(--color-primary);
  color: var(--bg-page);
  font-size: var(--font-size-body, 13px);
  font-weight: 600;
  cursor: pointer;
}
.news-primary:disabled {
  opacity: 0.6;
  cursor: default;
}
.news-link-btn {
  border: 0;
  background: none;
  padding: 0;
  color: var(--text-tertiary);
  font-size: var(--font-size-label, 12px);
  cursor: pointer;
}
.news-link-btn:hover {
  color: var(--text-primary);
}
.news-link-btn.danger:hover {
  color: var(--color-danger-ink);
}
.news-link-btn:disabled {
  opacity: 0.5;
  cursor: default;
}
.news-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.news-list-row {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 10px 12px;
  /* 列表行之间用块面 + 间距分层，不再压 1px 横线 */
  border: 0;
  border-radius: var(--radius-card, 10px);
  background: var(--bg-card);
}
.news-list-row.failing .news-list-title {
  color: var(--color-danger-ink);
}
.news-list-row.muted {
  opacity: 0.65;
}
.news-list-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1;
}
.news-list-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--font-size-lg, 14px);
  font-weight: 600;
}
.news-list-sub,
.news-list-status {
  font-size: var(--font-size-label, 12px);
  color: var(--text-tertiary);
}
/* 错误只露分类（人话），原始串收进可展开的详情，默认收起 */
.news-list-error {
  font-size: var(--font-size-label, 12px);
  color: var(--color-danger-ink);
}
.news-list-error summary {
  cursor: pointer;
}
.news-list-error summary::marker {
  color: var(--color-danger-ink);
}
.news-list-error-detail {
  margin: 4px 0 0;
  font-size: var(--font-size-tag, 11px);
  line-height: 1.6;
  color: var(--text-tertiary);
  word-break: break-all;
}
.news-tag {
  padding: 0 6px;
  border: 0;
  border-radius: var(--radius-tag, 6px);
  background: var(--bg-hover);
  font-size: var(--font-size-tag, 11px);
  font-weight: 500;
  color: var(--text-secondary);
}
.news-list-actions {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  flex: none;
  justify-content: flex-end;
}
.news-note {
  margin: 8px 0 0;
  font-size: var(--font-size-label, 12px);
  line-height: 1.7;
  color: var(--text-tertiary);
}
.news-autostart {
  margin: 6px 0;
  font-size: var(--font-size-body, 13px);
}
.news-form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 14px;
  margin-top: 8px;
}
.news-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  font-size: var(--font-size-label, 12px);
  color: var(--text-secondary);
}
.news-field-wide {
  grid-column: 1 / -1;
}
.news-field.checkbox {
  flex-direction: row;
  align-items: center;
  gap: 8px;
}
.news-field input {
  width: 100%;
  min-width: 0;
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--border-input, var(--border));
  border-radius: var(--radius-button, 8px);
  background: var(--bg-page);
  color: var(--text-primary);
  font-size: var(--font-size-body, 13px);
}
.news-field input[type='checkbox'] {
  width: 16px;
  height: 16px;
  padding: 0;
}
.news-field input:focus-visible {
  outline: none;
  border-color: var(--color-info);
  box-shadow: var(--shadow-input-focus);
}
.news-field small {
  font-size: var(--font-size-tag, 11px);
  color: var(--text-tertiary);
}
.news-form-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-top: 12px;
}
.news-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--font-size-label, 12px);
}
.news-table th {
  text-align: start;
  font-weight: 600;
  color: var(--text-secondary);
  padding: 6px 8px 6px 0;
  border-bottom: 1px solid var(--border-strong);
}
.news-table td {
  padding: 6px 8px 6px 0;
  border-bottom: 1px solid var(--border);
  color: var(--text-secondary);
}
.news-table tr.failing td {
  color: var(--color-danger-ink);
}
.news-table .numeric {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.news-export-box {
  margin-top: 12px;
  width: 100%;
  min-height: 160px;
  padding: 10px;
  border: 1px solid var(--border-input, var(--border));
  border-radius: var(--radius-card, 10px);
  background: var(--bg-page);
  color: var(--text-secondary);
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: var(--font-size-label, 12px);
  line-height: 1.6;
  resize: vertical;
}
.news-empty {
  margin: 0;
  padding: 24px 0;
  color: var(--text-secondary);
}
.news-empty b {
  display: block;
  font-size: var(--font-size-body, 13px);
  font-weight: 600;
  margin-bottom: 4px;
}
.news-error {
  margin: 0 auto 12px;
  padding: 10px 12px;
  border-radius: var(--radius-card, 10px);
  background: var(--color-danger-light);
  color: var(--color-danger-ink);
  font-size: var(--font-size-label, 12px);
}
@media (max-width: 720px) {
  .news-settings {
    grid-template-columns: 112px minmax(0, 1fr);
  }
  .news-settings-head {
    padding-inline: 12px;
  }
  .news-tabs {
    padding: 12px 8px;
  }
  .news-settings-body {
    padding: 14px 12px 36px;
  }
  .news-form-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .news-list-row {
    flex-direction: column;
  }
  .news-list-actions {
    justify-content: flex-start;
  }
}
</style>
