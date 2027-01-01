<template>
  <main class="lite-app">
    <header class="lite-header">
      <div>
        <div class="brand-line">
          <img src="/static/image/icon/48.png" alt="京保保Lite" />
          <div>
            <h1>京保保Lite</h1>
            <p>京豆签到与订单价保</p>
          </div>
        </div>
      </div>
      <button
        type="button"
        :class="`login-state ${view.loginClass}`"
        @click="controller.openLogin"
      >
        <span></span>{{ view.loginLabel }}
      </button>
    </header>

    <ScheduleCards :state="state" :view="view" @run-bean="controller.runBeanCheckin" />
    <section class="orders-panel">
      <nav class="content-tabs" aria-label="Lite 内容">
        <button type="button" :class="state.activePanel === 'checkins' ? 'active' : ''" @click="state.activePanel = 'checkins'">签到记录</button>
        <button type="button" :class="state.activePanel === 'orders' ? 'active' : ''" @click="state.activePanel = 'orders'">最近订单</button>
      </nav>
      <RecentOrders v-if="state.activePanel === 'orders'" :orders="state.orders" :prices="state.skuPriceList" :loading-orders="state.loadingOrders" />
      <CheckinRecords v-else :messages="state.checkinMessages" :deleting-message-id="state.deletingMessageId" @delete-record="controller.deleteCheckinRecord" />
    </section>
    <footer>
      <span>固定任务：{{ scheduleLabel(TASK_IDS.BEAN) }} 签到 · {{ scheduleLabel(TASK_IDS.ORDERS) }} 订单价保</span>
      <span>V{{ currentVersion }}</span>
    </footer>
  </main>
</template>

<script setup>
import '../../static/style/popup-lite.css'
import { reactive, onMounted, onBeforeUnmount } from 'vue'
import ScheduleCards from './ScheduleCards.vue'
import CheckinRecords from './CheckinRecords.vue'
import RecentOrders from './RecentOrders.vue'
import { createRuntimeClient } from '../platform/runtime.js'
import { createSettings } from '../platform/settings.js'
import { createPopupState, createPopupController } from '../popup/controller.js'
import { createPopupViewModel, scheduleLabel } from '../popup/view-model.js'
import { TASK_IDS } from '../shared/policy.js'

const settings = createSettings(localStorage)
const state = reactive(createPopupState(settings))
const view = createPopupViewModel(state)
const client = createRuntimeClient({ runtime: chrome.runtime, timers: window })
const controller = createPopupController({ state, settings, client, timers: window })
const currentVersion = process.env.VERSION
onMounted(controller.mount)
onBeforeUnmount(controller.dispose)
</script>
