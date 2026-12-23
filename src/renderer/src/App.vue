<script setup lang="ts">
import { computed, onMounted, onUnmounted, provide, ref, watch } from 'vue'
import { useLexisApp } from './composables/useLexisApp'
import { buildRecentCalendar } from './utils/date'
import CapsuleBar from './components/CapsuleBar.vue'
import LearningCard from './components/LearningCard.vue'
import MyContentDrawer from './components/MyContentDrawer.vue'
import WalkmanDrawer from './components/WalkmanDrawer.vue'
import DictationDrawer from './components/DictationDrawer.vue'
import WordbookDrawer from './components/WordbookDrawer.vue'
import DashboardDrawer from './components/DashboardDrawer.vue'
import OverviewDrawer from './components/OverviewDrawer.vue'
import SettingsDrawer from './components/SettingsDrawer.vue'
import AiStoryDrawer from './components/AiStoryDrawer.vue'
import AiLookupDrawer from './components/AiLookupDrawer.vue'
import WindowResizeHandles from './components/WindowResizeHandles.vue'
import ToastHost from './components/ToastHost.vue'

const app = useLexisApp()
const cloudSignedIn = computed(
  () => app.state.value?.capabilities?.mode !== 'local' && Boolean(app.state.value?.session?.uid)
)
provide('cloudSignedIn', cloudSignedIn)

// Apply before the first populated render, including menus portalled to document.body.
watch(
  () => app.state.value?.settings.skin,
  (skin) => {
    const root = document.documentElement
    const resolved = skin ?? 'default'
    root.dataset.skin = resolved
    root.classList.toggle('dark', resolved === 'default')
  },
  { immediate: true }
)

const signedInToday = computed(() => {
  if (app.lastSignIn.value?.ok) return true
  const cal = buildRecentCalendar(app.state.value?.dashboard?.calendar, 1)
  return !!cal[0]?.signedIn
})

const rootStyle = computed(() => {
  const s = app.state.value?.settings
  return {
    '--lexis-capsule-alpha': String(s?.capsuleOpacity ?? 0.82),
    '--lexis-card-alpha': String(s?.cardOpacity ?? 0.92)
  }
})

watch(
  rootStyle,
  (vars) => {
    const root = document.documentElement
    root.style.setProperty('--lexis-capsule-alpha', vars['--lexis-capsule-alpha'])
    root.style.setProperty('--lexis-card-alpha', vars['--lexis-card-alpha'])
    const cardAlpha = Number(vars['--lexis-card-alpha'])
    root.dataset.lowCardAlpha = Number.isFinite(cardAlpha) && cardAlpha < 0.72 ? 'true' : 'false'
  },
  { immediate: true }
)

const isMac = computed(
  () => typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent)
)

// macOS menubar word ticker (Tray.setTitle)
const menuBarTitle = computed(() => {
  if (!isMac.value) return ''
  const mode = app.state.value?.settings.macMenuBarMode || 'off'
  if (mode === 'off') return ''
  const activeWord = app.walkman.active.value ? app.walkman.activeWord.value : app.currentWord.value
  if (!activeWord) return ''
  if (mode === 'word') return activeWord.w
  const s = activeWord.senses?.[0]
  const meaning = s ? `${s.p ? `${s.p} ` : ''}${s.i || ''}`.trim() : ''
  return meaning ? `${activeWord.w} · ${meaning.slice(0, 16)}` : activeWord.w
})

watch(
  menuBarTitle,
  (title) => {
    if (isMac.value) {
      window.api.setMenuBarTitle(title)
    }
  },
  { immediate: true }
)

// Gentle rhythm micro-review breathing pulse (non-intrusive dot glow when due reviews exist)
const reviewPulseActive = ref(false)
let lastStudyActivityAt = Date.now()
let pulseCheckTimer: ReturnType<typeof setInterval> | null = null

function resetReviewPulse(): void {
  lastStudyActivityAt = Date.now()
  reviewPulseActive.value = false
}

watch(
  () => [
    app.collapsed.value,
    app.totalLearnedCount.value,
    app.dueReviewCount.value,
    app.state.value?.settings.reviewPulseMinutes
  ],
  ([isCollapsed, , dueCount, minutes]) => {
    if (!isCollapsed || !minutes || Number(minutes) <= 0 || Number(dueCount) <= 0) {
      resetReviewPulse()
    }
  }
)

onMounted(() => {
  pulseCheckTimer = setInterval(() => {
    const mins = Number(app.state.value?.settings.reviewPulseMinutes || 0)
    if (
      mins > 0 &&
      app.collapsed.value &&
      !app.walkman.active.value &&
      app.dueReviewCount.value > 0 &&
      Date.now() - lastStudyActivityAt >= mins * 60 * 1000
    ) {
      reviewPulseActive.value = true
    } else if (!app.collapsed.value || mins <= 0 || app.dueReviewCount.value <= 0) {
      reviewPulseActive.value = false
    }
  }, 30_000)
})

onUnmounted(() => {
  if (pulseCheckTimer) {
    clearInterval(pulseCheckTimer)
    pulseCheckTimer = null
  }
})

function collapseCard(): void {
  void window.api.setCollapsed(true)
}

function openFavQueueFromMyContent(): void {
  app.closeDrawer()
  app.setQueueScope('favs')
}

function onAppContextMenu(ev: MouseEvent): void {
  const target = ev.target as HTMLElement | null
  if (target?.closest('input, textarea, [contenteditable="true"]')) return
  const sel = window.getSelection()?.toString().trim()
  if (sel) return
  ev.preventDefault()
  void window.api.showContextMenu()
}
</script>

<template>
  <div
    v-if="app.state.value"
    :style="rootStyle"
    class="relative h-full w-full bg-transparent"
    @contextmenu="onAppContextMenu"
  >
    <CapsuleBar
      v-if="app.collapsed.value"
      :skin="app.state.value.settings.skin"
      :word="app.currentWord.value"
      :logged-in="!!app.state.value.session"
      :data-source="app.state.value.settings.dataSource"
      :accent="app.state.value.settings.accent"
      :learned-count="app.totalLearnedCount.value"
      :total-count="app.totalWordsCount.value"
      :fav="app.currentWord.value ? app.isFav(app.currentWord.value.id) : false"
      :paused="app.paused.value"
      :word-only="!!app.state.value.settings.capsuleWordOnly"
      :show-phonetic="app.state.value.settings.capsuleShowPhonetic !== false"
      :show-meaning="app.state.value.settings.capsuleShowMeaning !== false"
      :show-progress="app.state.value.settings.capsuleShowProgress !== false"
      :walkman-lyrics-bar="app.state.value.settings.walkmanLyricsBar !== false"
      :due-review-count="app.dueReviewCount.value"
      :review-pulse-active="reviewPulseActive"
      :opacity="app.state.value.settings.capsuleOpacity"
      :text-color="app.state.value.settings.capsuleTextColor"
      :walkman="app.walkman"
      @hover-change="(h) => (app.capsuleHovered.value = h)"
    />

    <template v-else>
      <LearningCard
        v-show="app.activeDrawer.value === 'none'"
        :skin="app.state.value.settings.skin"
        :word="app.currentWord.value"
        :book-words="app.state.value.words"
        :detail="app.currentDetail.value"
        :detail-loading="app.currentDetailLoading.value"
        :logged-in="!!app.state.value.session"
        :data-source="app.state.value.settings.dataSource"
        :book="app.state.value.book"
        :mode="app.mode.value"
        :tab="app.tab.value"
        :queue-scope="app.queueScope.value"
        :revealed="app.revealed.value"
        :quiz="app.quiz.value"
        :fav="app.currentWord.value ? app.isFav(app.currentWord.value.id) : false"
        :fav-count="app.favCount.value"
        :learned-count="app.totalLearnedCount.value"
        :total-count="app.totalWordsCount.value"
        :daily-goal="app.dailyGoal.value"
        :daily-target="app.dailyTarget.value"
        :learned-today="app.learnedTodayCount.value"
        :due-review-count="app.dueReviewCount.value"
        :fsrs-preview="app.currentFsrsPreview.value"
        :daily-completed="app.dailyCompleted.value"
        :signed-in-today="signedInToday"
        :accent="app.state.value.settings.accent"
        :ex-rate="app.state.value.settings.exRate"
        :show-example-image="app.state.value.settings.showExampleImage"
        :playing-key="app.audio.playingKey.value"
        :ai-config="app.state.value.settings.ai"
        :keybindings="app.state.value.settings.keybindings"
        :spell-hint-mode="app.state.value.settings.spellHintMode"
        :spell-sound="app.state.value.settings.spellSound"
        :is-card-active="!app.collapsed.value && app.activeDrawer.value === 'none'"
        :queue-index="app.idx.value"
        :queue-length="app.queue.value.length"
        :register-esc-handler="app.registerEscHandler"
        @update:mode="app.setMode"
        @update:tab="(t) => (app.tab.value = t)"
        @update:scope="app.setQueueScope"
        @update:spell-hint-mode="(m) => app.saveSettings({ spellHintMode: m })"
        @update:spell-sound="(v) => app.saveSettings({ spellSound: v })"
        @reveal="app.revealed.value = true"
        @pick-quiz="app.pickQuizOption"
        @mark="app.markWord"
        @next="app.nextWord(false)"
        @toggle-fav="app.toggleFav"
        @open-my-content="app.openDrawer('my-content')"
        @open-wordbook="app.openWordbook({ initialTab: 'all' })"
        @open-dashboard="app.openDrawer('dashboard')"
        @open-walkman="app.openWalkman({})"
        @open-settings="app.openSettingsTab('account')"
        @open-ai-settings="app.openSettingsTab('ai', true)"
        @open-ai-story="app.openAiStory(true)"
        @switch-to-local="
          async () => {
            if (await app.switchDataSource('local')) {
              app.openSettingsTab('account')
            }
          }
        "
        @switch-to-cloud="app.switchDataSource('cloud')"
        @collapse="collapseCard"
        @play-word="
          (acc) => app.currentWord.value && app.audio.playWord(app.currentWord.value, acc)
        "
        @play-url="
          (url, key, fallbackText) =>
            app.audio.playUrl(
              url,
              app.state.value?.settings.exRate || 1,
              key,
              fallbackText,
              app.state.value?.settings.accent || 'US'
            )
        "
        @speak="
          (text, key, lemma, acc) =>
            app.audio.speak(text, acc || app.state.value?.settings.accent || 'US', key, lemma)
        "
        @finish-daily="app.reportFinishDaily"
        @add-extra-daily="app.addExtraDaily"
      />

      <MyContentDrawer
        v-if="app.activeDrawer.value === 'my-content'"
        :book="app.state.value.book"
        :words="app.state.value.words"
        :chapters="app.state.value.chapters"
        :progress="app.state.value.progress"
        :ai-enabled="app.state.value.settings.ai?.enabled"
        :register-esc-handler="app.registerEscHandler"
        @close="app.closeDrawer"
        @open-walkman="
          (source, openSettings) => app.openWalkman({ initialSource: source, openSettings }, true)
        "
        @open-dictation-units="app.openDictation({ initialStep: 'units' }, true)"
        @open-dictation-source="
          (wordIds, title) =>
            app.openDictation(
              { initialStep: 'setup', customWordIds: wordIds, customTitle: title },
              true
            )
        "
        @open-wordbook="
          (tab, dateFilter) =>
            app.openWordbook({ initialTab: tab, initialDateFilter: dateFilter || null }, true)
        "
        @open-fav-queue="openFavQueueFromMyContent"
        @open-spell="
          () => {
            app.closeDrawer()
            app.setMode('spell')
          }
        "
        @open-ai-story="app.openAiStory(true)"
        @open-ai-lookup="(tab) => app.openAiLookup('', tab, true)"
        @open-ai-settings="app.openSettingsTab('ai', true)"
      />

      <WalkmanDrawer
        v-if="app.activeDrawer.value === 'walkman'"
        :walkman="app.walkman"
        :register-esc-handler="app.registerEscHandler"
        :open-settings-on-mount="app.walkmanLaunch.value.openSettings"
        :show-back="app.drawerStack.value.length > 0"
        @minimize="app.minimizeWalkmanToCapsule"
        @exit-back="app.exitWalkman(true)"
        @exit-close="app.exitWalkman(false)"
        @update-config="app.updateWalkmanConfig"
        @toggle-fav="app.toggleFavById"
      />

      <DictationDrawer
        v-if="app.activeDrawer.value === 'dictation'"
        :words="app.state.value.words"
        :chapters="app.state.value.chapters"
        :progress="app.state.value.progress"
        :accent="app.state.value.settings.accent"
        :config="app.state.value.settings.dictation"
        :initial-step="app.dictationLaunch.value.initialStep"
        :custom-word-ids="app.dictationLaunch.value.customWordIds"
        :external-words="app.dictationLaunch.value.externalWords"
        :custom-title="app.dictationLaunch.value.customTitle"
        :show-back="app.drawerStack.value.length > 0"
        :register-esc-handler="app.registerEscHandler"
        @back="app.goBackDrawer"
        @close="app.closeDrawer"
        @update-config="
          (partial) =>
            app.saveSettings({
              dictation: { ...app.state.value!.settings.dictation, ...partial }
            })
        "
        @toggle-fav="app.toggleFavById"
      />

      <WordbookDrawer
        v-if="app.activeDrawer.value === 'wordbook'"
        :book="app.state.value.book"
        :words="app.state.value.words"
        :chapters="app.state.value.chapters"
        :progress="app.state.value.progress"
        :accent="app.state.value.settings.accent"
        :initial-tab="app.wordbookLaunch.value.initialTab"
        :initial-date-filter="app.wordbookLaunch.value.initialDateFilter"
        :show-back="app.drawerStack.value.length > 0"
        :register-esc-handler="app.registerEscHandler"
        @back="app.goBackDrawer"
        @close="app.closeDrawer"
        @toggle-fav="app.toggleFavById"
        @open-walkman="
          (wordIds, title) =>
            app.openWalkman(
              {
                initialSource: 'custom',
                customWordIds: wordIds,
                customTitle: title,
                openSettings: true
              },
              true
            )
        "
        @open-dictation="
          (wordIds, title) =>
            app.openDictation(
              { initialStep: 'setup', customWordIds: wordIds, customTitle: title },
              true
            )
        "
        @toast="app.showToast"
      />

      <DashboardDrawer
        v-if="app.activeDrawer.value === 'dashboard'"
        :capabilities="app.state.value.capabilities"
        :session="app.state.value.session"
        :plan="app.state.value.plan"
        :dashboard="app.state.value.dashboard"
        :book="app.state.value.book"
        :local-books="app.state.value.localBooks"
        :learned-count="app.totalLearnedCount.value"
        :total-count="app.totalWordsCount.value"
        :learned-today="app.learnedTodayCount.value"
        :syncing="app.syncing.value"
        :signing-in="app.signingIn.value"
        :last-sign-in="app.lastSignIn.value"
        :remote-books="app.remoteBooks.value"
        :books-loading="app.booksLoading.value"
        :switching-book-id="app.switchingBookId.value"
        :register-esc-handler="app.registerEscHandler"
        @close="app.closeDrawer"
        @sync="app.syncNow"
        @sign-in="app.triggerSignIn"
        @update-daily-goal="app.updateDailyGoal"
        @finish-daily="app.reportFinishDaily"
        @load-wordbooks="app.loadWordbooks"
        @switch-book="app.switchWordbook"
        @switch-local-book="app.switchLocalWordbook"
        @open-local-import="app.openSettingsTab('account', true)"
        @open-overview="app.openOverview(true)"
      />

      <OverviewDrawer
        v-if="app.activeDrawer.value === 'overview'"
        :session="app.state.value.session"
        :data-source="app.state.value.settings.dataSource"
        :book="app.state.value.book"
        :words="app.state.value.words"
        :progress="app.state.value.progress"
        :daily-goal="app.dailyGoal.value"
        :learned-count="app.totalLearnedCount.value"
        :fav-count="app.favCount.value"
        :ai-enabled="app.state.value.settings.ai?.enabled"
        :show-back="app.drawerStack.value.length > 0"
        @back="app.goBackDrawer"
        @close="app.closeDrawer"
        @open-settings="app.openSettingsTab('account', true)"
        @open-ai-settings="app.openSettingsTab('ai', true)"
        @open-walkman-ids="
          (ids, title) =>
            app.openWalkman(
              {
                initialSource: 'custom',
                customWordIds: ids,
                customTitle: title,
                openSettings: true
              },
              true
            )
        "
        @open-dictation-ids="
          (ids, title) =>
            app.openDictation(
              { initialStep: 'setup', customWordIds: ids, customTitle: title },
              true
            )
        "
        @toast="app.showToast"
      />

      <AiStoryDrawer
        v-if="app.activeDrawer.value === 'ai-story'"
        :words="app.state.value.words"
        :progress="app.state.value.progress"
        :accent="app.state.value.settings.accent"
        :show-back="app.drawerStack.value.length > 0"
        :register-esc-handler="app.registerEscHandler"
        @back="app.goBackDrawer"
        @close="app.closeDrawer"
        @open-ai-settings="app.openSettingsTab('ai', true)"
      />

      <AiLookupDrawer
        v-if="app.activeDrawer.value === 'ai-lookup'"
        :key="app.aiLookupLaunch.value.seq"
        :accent="app.state.value.settings.accent"
        :ai-enabled="app.state.value.settings.ai?.enabled"
        :initial-text="app.aiLookupLaunch.value.initialText"
        :initial-tab="app.aiLookupLaunch.value.initialTab"
        :show-back="app.drawerStack.value.length > 0"
        @back="app.goBackDrawer"
        @close="app.closeDrawer"
        @open-ai-settings="app.openSettingsTab('ai', true)"
        @open-walkman-words="
          (words, title) =>
            app.openWalkman(
              {
                initialSource: 'custom',
                externalWords: words,
                customTitle: title,
                openSettings: true
              },
              true
            )
        "
        @open-dictation-words="
          (words, title) =>
            app.openDictation(
              { initialStep: 'setup', externalWords: words, customTitle: title },
              true
            )
        "
      />

      <SettingsDrawer
        v-if="app.activeDrawer.value === 'settings'"
        :settings="app.state.value.settings"
        :capabilities="app.state.value.capabilities"
        :preferences="app.state.value.preferences"
        :session="app.state.value.session"
        :plan="app.state.value.plan"
        :book="app.state.value.book"
        :local-books="app.state.value.localBooks"
        :fsrs-stats="app.fsrsStats.value"
        :cache="app.state.value.cache"
        :learned-count="app.totalLearnedCount.value"
        :total-count="app.totalWordsCount.value"
        :syncing="app.syncing.value"
        :app-version="app.state.value.appVersion"
        :initial-tab="app.settingsInitialTab.value"
        @close="app.closeDrawer"
        @preview-settings="app.previewSettings"
        @save-settings="app.saveSettings"
        @save-preferences="app.savePreferences"
        @switch-data-source="app.switchDataSource"
        @switch-local-book="app.switchLocalWordbook"
        @delete-local-book="app.deleteLocalWordbook"
        @local-imported="app.applyImportedState"
        @sync="app.syncNow"
        @logout="app.logout"
        @login-success="app.onLoginSuccess"
      />
      <WindowResizeHandles />
    </template>

    <ToastHost
      :visible="app.toast.value.visible"
      :message="app.toast.value.message"
      :tone="app.toast.value.tone"
    />
  </div>
</template>
