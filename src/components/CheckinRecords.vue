<template>

        <div class="section-heading">
          <div>
            <h2>签到通知记录</h2>
            <p>余额差额按今日余额减昨日余额计算</p>
          </div>
        </div>

        <div v-if="messages.length < 1" class="empty-state">
          <span class="empty-icon">豆</span>
          <h3>暂无签到记录</h3>
          <p>成功签到并刷新余额后会显示在这里</p>
        </div>

        <div v-else class="checkin-list">
          <article
            v-for="message in messages"
            :key="message.id"
            :class="`checkin-record ${message.status || ''}`"
          >
            <span class="record-icon">{{ message.status == 'success' ? '豆' : '!' }}</span>
            <div class="record-content">
              <p v-if="message.status == 'success'">
                <strong>{{ recordPrefix(message) }}</strong><span>{{ recordBalance(message) }}</span>
              </p>
              <p v-else>
                <strong>{{ recordDate(message) }}签到失败，</strong><span>{{ message.content }}</span>
              </p>
              <time>{{ message.displayTime }}</time>
            </div>
            <button
              type="button"
              class="delete-record"
              :aria-label="`删除 ${recordDate(message)} 签到记录`"
              :disabled="deletingMessageId == message.id"
              @click="$emit('delete-record', message)"
            >{{ deletingMessageId == message.id ? '删除中' : '删除' }}</button>
          </article>
        </div>
</template>

<script setup>
import { recordDate, recordPrefix, recordBalance } from '../popup/view-model.js'
defineProps({ messages: { type: Array, required: true }, deletingMessageId: { default: null } })
defineEmits(['delete-record'])
</script>
