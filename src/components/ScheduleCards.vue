<template>
    <section class="schedule-grid" aria-label="每日固定任务">
      <article class="schedule-card bean-card">
        <div class="schedule-card__top">
          <span class="schedule-icon">豆</span>
          <span class="fixed-time">每日 {{ scheduleLabel(TASK_IDS.BEAN) }}</span>
        </div>
        <h2>京豆签到</h2>
        <div class="bean-balance">
          <strong>{{ view.currentBeanBalance }}</strong><span>京豆</span>
        </div>
        <div class="bean-action-row">
          <span :class="`task-state ${view.beanCompletedToday ? 'success' : 'pending'}`">
            {{ view.beanStatusLabel }}
          </span>
          <button type="button" :disabled="state.runningBean" @click="$emit('run-bean')">
            {{ state.runningBean ? '签到中…' : (view.beanCompletedToday ? '刷新余额' : '立即签到') }}
          </button>
        </div>
        <p :class="{ 'action-error': state.beanActionError || state.messagesLoadError }">
          {{ state.beanActionError || state.messagesLoadError || view.beanStatusDetail }}
        </p>
      </article>

      <article class="schedule-card order-card">
        <div class="schedule-card__top">
          <span class="schedule-icon">保</span>
          <span class="fixed-time">每日 {{ scheduleLabel(TASK_IDS.ORDERS) }}</span>
        </div>
        <h2>订单刷新</h2>
        <strong :class="view.orderRanToday ? 'success' : 'pending'">
          {{ view.orderStatusLabel }}
        </strong>
        <p :class="{ 'action-error': state.ordersLoadError }">{{ state.ordersLoadError || view.orderStatusDetail }}</p>
      </article>
    </section>

</template>

<script setup>
import { scheduleLabel } from '../popup/view-model.js'
import { TASK_IDS } from '../shared/policy.js'
defineProps({ state: { type: Object, required: true }, view: { type: Object, required: true } })
defineEmits(['run-bean'])
</script>
