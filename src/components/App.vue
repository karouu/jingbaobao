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
        :class="`login-state ${loginClass}`"
        @click="openLogin"
      >
        <span></span>{{ loginLabel }}
      </button>
    </header>

    <section class="schedule-grid" aria-label="每日固定任务">
      <article class="schedule-card bean-card">
        <div class="schedule-card__top">
          <span class="schedule-icon">豆</span>
          <span class="fixed-time">每日 09:00</span>
        </div>
        <h2>京豆签到</h2>
        <div class="bean-balance">
          <strong>{{ currentBeanBalance }}</strong><span>京豆</span>
        </div>
        <div class="bean-action-row">
          <span :class="`task-state ${beanCompletedToday ? 'success' : 'pending'}`">
            {{ beanStatusLabel }}
          </span>
          <button type="button" :disabled="runningBean" @click="runBeanCheckin">
            {{ runningBean ? '签到中…' : (beanCompletedToday ? '刷新余额' : '立即签到') }}
          </button>
        </div>
        <p :class="beanActionError ? 'action-error' : ''">
          {{ beanActionError || beanStatusDetail }}
        </p>
      </article>

      <article class="schedule-card order-card">
        <div class="schedule-card__top">
          <span class="schedule-icon">保</span>
          <span class="fixed-time">每日 10:00</span>
        </div>
        <h2>订单刷新</h2>
        <strong :class="orderRanToday ? 'success' : 'pending'">
          {{ orderRanToday ? '今日已刷新' : '等待今日刷新' }}
        </strong>
        <p>{{ orderStatusDetail }}</p>
      </article>
    </section>

    <section class="orders-panel">
      <nav class="content-tabs" aria-label="Lite 内容">
        <button
          type="button"
          :class="activePanel == 'orders' ? 'active' : ''"
          @click="activePanel = 'orders'"
        >最近订单</button>
        <button
          type="button"
          :class="activePanel == 'checkins' ? 'active' : ''"
          @click="activePanel = 'checkins'"
        >签到记录</button>
      </nav>

      <template v-if="activePanel == 'orders'">
        <div class="section-heading">
          <div>
            <h2>最近订单</h2>
            <p>仅显示京东价保有效期内的商品</p>
          </div>
          <a href="https://order.jd.com/center/list.action" target="_blank">查看全部订单</a>
        </div>

        <div v-if="loadingOrders" class="empty-state">
          <span class="loading-dot"></span>
          <p>正在读取最近订单…</p>
        </div>

        <div v-else-if="orders.length < 1" class="empty-state">
          <span class="empty-icon">✓</span>
          <h3>暂无价保期内订单</h3>
          <p>每天 10:00 会自动刷新一次</p>
        </div>

        <div v-else class="order-list">
          <article v-for="order in orders" :key="order.id" class="order-card-item">
            <div class="order-meta">
              <span>{{ order.displayTime }}</span>
              <span v-if="order.id">订单 {{ order.id }}</span>
            </div>

            <div
              v-for="(good, index) in order.goods"
              :key="`${order.id}-${good.sku}-${index}`"
              class="good-row"
            >
              <a
                class="good-image"
                :href="productUrl(good)"
                target="_blank"
                tabindex="-1"
              >
                <img
                  v-if="good.img"
                  :src="normalizeImageUrl(good.img)"
                  :alt="good.name"
                  @error.once="hideBrokenImage"
                />
                <span v-else>JD</span>
              </a>

              <div class="good-content">
                <a class="good-name" :href="productUrl(good)" target="_blank">
                  {{ good.name }}
                </a>
                <div class="price-line">
                  <span>下单价 ¥{{ formatMoney(good.order_price) }}</span>
                  <span v-if="currentPrice(good) !== null">
                    当前价 ¥{{ formatMoney(currentPrice(good)) }}
                  </span>
                  <span v-else class="muted">等待价格刷新</span>
                </div>

                <div v-if="priceDifference(good) > 0" class="protection-row">
                  <span class="price-drop">
                    已降 ¥{{ formatMoney(priceDifference(good)) }}
                  </span>
                  <a
                    class="protection-button"
                    href="https://pcsitepp-fm.jd.com/rest/pricepro/priceapply"
                    target="_blank"
                  >申请价保</a>
                </div>

                <div v-if="good.logs && good.logs.length" class="protection-logs">
                  <p
                    v-for="(log, logIndex) in good.logs"
                    :key="logIndex"
                    :class="log.status"
                  >
                    {{ log.message }}
                  </p>
                </div>
              </div>
            </div>
          </article>
        </div>
      </template>

      <template v-else>
        <div class="section-heading">
          <div>
            <h2>签到通知记录</h2>
            <p>余额差额按今日余额减昨日余额计算</p>
          </div>
        </div>

        <div v-if="checkinMessages.length < 1" class="empty-state">
          <span class="empty-icon">豆</span>
          <h3>暂无签到记录</h3>
          <p>成功签到并刷新余额后会显示在这里</p>
        </div>

        <div v-else class="checkin-list">
          <article
            v-for="message in checkinMessages"
            :key="message.id"
            :class="`checkin-record ${message.status || ''}`"
          >
            <span class="record-icon">{{ message.status == 'success' ? '豆' : '!' }}</span>
            <div class="record-content">
              <p v-if="message.status == 'success'">
                <strong>{{ checkinRecordPrefix(message) }}</strong><span>{{ checkinRecordBalance(message) }}</span>
              </p>
              <p v-else>
                <strong>{{ checkinRecordDate(message) }}签到失败，</strong><span>{{ message.content }}</span>
              </p>
              <time>{{ message.displayTime }}</time>
            </div>
            <button
              type="button"
              class="delete-record"
              :aria-label="`删除 ${checkinRecordDate(message)} 签到记录`"
              :disabled="deletingMessageId == message.id"
              @click="deleteCheckinRecord(message)"
            >{{ deletingMessageId == message.id ? '删除中' : '删除' }}</button>
          </article>
        </div>
      </template>
    </section>

    <footer>
      <span>固定任务：09:00 签到 · 10:00 订单价保</span>
      <span>V{{ currentVersion }}</span>
    </footer>
  </main>
</template>

<script>
import "../../static/style/popup-lite.css";

import { DateTime } from "luxon";
import { getLoginState } from "../account";
import { getSetting, readableTime } from "../utils";

function uniqueGoods(goods) {
  if (!Array.isArray(goods)) return [];
  const seen = new Set();
  return goods.filter((good) => {
    if (!good) return false;
    const key = [
      good.sku || "",
      good.name || "",
      Number(good.order_price || 0),
      Number(good.quantity || 1),
    ].join("|");
    if (seen.has(key)) return false;
    seen.add(key);
    return Number(good.order_price || 0) > 0;
  });
}

export default {
  name: "LiteApp",
  data() {
    return {
      currentVersion: process.env.VERSION,
      loadingOrders: true,
      orders: [],
      skuPriceList: {},
      beanRecord: null,
      checkinMessages: [],
      orderLastRunAt: null,
      loginState: getLoginState(),
      activePanel: "orders",
      runningBean: false,
      beanRunStartedAt: null,
      beanRunTimeoutId: null,
      beanActionError: "",
      deletingMessageId: null,
      runtimeListener: null,
    };
  },
  computed: {
    loginClass() {
      return this.loginState.pc && this.loginState.pc.state === "alive"
        ? "alive"
        : "warning";
    },
    loginLabel() {
      return this.loginClass === "alive" ? "京东已登录" : "登录京东";
    },
    beanCompletedToday() {
      if (!this.beanRecord || !this.beanRecord.date) return false;
      const recordDate = DateTime.fromISO(String(this.beanRecord.date));
      return recordDate.isValid && DateTime.local().hasSame(recordDate, "day");
    },
    beanStatusLabel() {
      return this.beanCompletedToday ? "今日已签到" : "等待今日签到";
    },
    currentBeanBalance() {
      return this.formatBeanValue(this.beanRecord && this.beanRecord.balance);
    },
    beanStatusDetail() {
      if (this.beanCompletedToday) {
        const gained = this.beanRecord.value || "待次日计算";
        const accumulated = this.beanRecord.accumulatedValue || "0豆";
        return `今日获取 ${gained} · 累计 ${accumulated}`;
      }
      return this.nextScheduleText(9, 0);
    },
    orderRanToday() {
      if (!this.orderLastRunAt) return false;
      return DateTime.local().hasSame(
        DateTime.fromMillis(Number(this.orderLastRunAt)),
        "day"
      );
    },
    orderStatusDetail() {
      if (this.orderRanToday) {
        return `${readableTime(DateTime.fromMillis(Number(this.orderLastRunAt)))} · ${this.orders.length} 个订单`;
      }
      return this.nextScheduleText(10, 0);
    },
  },
  mounted() {
    this.refreshLocalState();
    this.loadOrders();
    this.loadMessages();
    chrome.runtime.sendMessage({ action: "clearUnread" });
    this.runtimeListener = (message) => {
      if (message.action === "orders_updated") {
        this.renderOrders(message.orders);
      }
      if (message.action === "messages_updated") {
        this.renderCheckinMessages(message.messages);
        this.refreshLocalState();
        if (
          this.runningBean &&
          Array.isArray(message.messages) &&
          message.messages.some((item) =>
            String(item.taskId) == "11" &&
            Number(item.timestamp) >= Number(this.beanRunStartedAt || 0)
          )
        ) {
          this.finishBeanRun();
          this.activePanel = "checkins";
        }
      }
      if (message.action === "loginState_updated") {
        this.refreshLocalState();
      }
    };
    chrome.runtime.onMessage.addListener(this.runtimeListener);
  },
  beforeUnmount() {
    if (this.beanRunTimeoutId) window.clearTimeout(this.beanRunTimeoutId);
    if (this.runtimeListener) {
      chrome.runtime.onMessage.removeListener(this.runtimeListener);
    }
  },
  methods: {
    refreshLocalState() {
      this.beanRecord = getSetting("jjb_checkin_bean", null);
      this.orderLastRunAt = getSetting("job1_lasttime", null);
      this.skuPriceList = getSetting("skuPriceList", {});
      this.renderCheckinMessages(getSetting("jjb_messages", []));
      this.loginState = getLoginState();
    },
    loadOrders() {
      this.renderOrders(getSetting("jjb_orders", []), false);
      chrome.runtime.sendMessage({ action: "getOrders" }, () => {
        window.setTimeout(() => {
          this.loadingOrders = false;
        }, 300);
      });
      window.setTimeout(() => {
        this.loadingOrders = false;
      }, 1500);
    },
    loadMessages() {
      this.renderCheckinMessages(getSetting("jjb_messages", []));
      chrome.runtime.sendMessage({ action: "getMessages" }, (response) => {
        if (response && Array.isArray(response.messages)) {
          this.renderCheckinMessages(response.messages);
        }
      });
    },
    renderCheckinMessages(messages) {
      this.checkinMessages = (Array.isArray(messages) ? messages : [])
        .filter((message) =>
          String(message.taskId) == "11" ||
          message.batch == "bean" ||
          String(message.id || "").indexOf("checkin:bean:") == 0
        )
        .sort((left, right) => Number(right.timestamp || 0) - Number(left.timestamp || 0))
        .map((message) => ({
          ...message,
          displayTime: message.timestamp
            ? readableTime(DateTime.fromMillis(Number(message.timestamp)))
            : "时间未知",
        }));
    },
    runBeanCheckin() {
      if (this.runningBean) return;
      this.runningBean = true;
      this.beanActionError = "";
      this.beanRunStartedAt = Date.now();
      chrome.runtime.sendMessage(
        { action: "runTask", taskId: "11", hideNotice: true },
        (response) => {
          if (!response || response.result !== "success") {
            this.finishBeanRun();
            this.beanActionError = response && response.message
              ? response.message
              : "未能启动京豆签到，请确认扩展后台正在运行";
            return;
          }
          this.beanRunTimeoutId = window.setTimeout(() => {
            this.finishBeanRun();
            this.beanActionError = "签到仍未返回结果，请检查京东登录状态";
          }, 2 * 60 * 1000);
        }
      );
    },
    finishBeanRun() {
      this.runningBean = false;
      this.beanRunStartedAt = null;
      if (this.beanRunTimeoutId) window.clearTimeout(this.beanRunTimeoutId);
      this.beanRunTimeoutId = null;
    },
    deleteCheckinRecord(message) {
      if (!message || !message.id || this.deletingMessageId) return;
      this.deletingMessageId = message.id;
      chrome.runtime.sendMessage(
        { action: "deleteMessage", messageId: message.id },
        (response) => {
          if (response && Array.isArray(response.messages)) {
            this.renderCheckinMessages(response.messages);
          } else if (!response || response.result !== "deleted") {
            this.beanActionError = "删除签到记录失败，请稍后重试";
          }
          this.deletingMessageId = null;
        }
      );
    },
    formatBeanValue(value) {
      if (value === null || typeof value == "undefined" || value === "") return "--";
      const match = String(value).replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
      return match ? match[0] : "--";
    },
    checkinRecordDate(message) {
      if (message && message.date) {
        const date = DateTime.fromISO(String(message.date));
        if (date.isValid) return date.toFormat("MM.dd");
      }
      const idDate = String(message && message.id || "").match(/(\d{4}-\d{2}-\d{2})$/);
      if (idDate) return DateTime.fromISO(idDate[1]).toFormat("MM.dd");
      const timestamp = Number(message && message.timestamp);
      return Number.isFinite(timestamp)
        ? DateTime.fromMillis(timestamp).toFormat("MM.dd")
        : "--.--";
    },
    checkinRecordPrefix(message) {
      return `${this.checkinRecordDate(message)}签到${this.formatBeanValue(message.value)}京豆-已累计获取${this.formatBeanValue(message.accumulatedValue)}京豆，`;
    },
    checkinRecordBalance(message) {
      return `当前京豆总计${this.formatBeanValue(message.balance)}`;
    },
    renderOrders(orders, finishLoading = true) {
      const normalizedOrders = Array.isArray(orders) ? orders : [];
      this.orders = normalizedOrders
        .map((order) => ({
          ...order,
          displayTime: order.timestamp
            ? readableTime(DateTime.fromMillis(Number(order.timestamp)))
            : "时间未知",
          goods: uniqueGoods(order.goods),
        }))
        .filter((order) => order.goods.length > 0);
      this.skuPriceList = getSetting("skuPriceList", {});
      if (finishLoading) this.loadingOrders = false;
    },
    currentPrice(good) {
      const priceInfo = good && good.sku ? this.skuPriceList[good.sku] : null;
      const value = Number(priceInfo && priceInfo.price);
      return Number.isFinite(value) && value > 0 ? value : null;
    },
    priceDifference(good) {
      const current = this.currentPrice(good);
      const paid = Number(good && good.order_price);
      if (current === null || !Number.isFinite(paid) || paid <= current) return 0;
      return Number((paid - current).toFixed(2));
    },
    formatMoney(value) {
      const number = Number(value);
      if (!Number.isFinite(number)) return "--";
      return number.toFixed(2).replace(/\.00$/, "");
    },
    productUrl(good) {
      return good && good.sku
        ? `https://item.jd.com/${good.sku}.html`
        : "https://order.jd.com/center/list.action";
    },
    normalizeImageUrl(url) {
      if (!url) return "";
      if (/^(https?:|data:|chrome-extension:)/.test(url)) return url;
      return url.indexOf("//") === 0 ? `https:${url}` : `https://${url}`;
    },
    hideBrokenImage(event) {
      if (event && event.target) event.target.style.display = "none";
    },
    nextScheduleText(hour, minute) {
      const now = DateTime.local();
      let next = now.set({ hour, minute, second: 0, millisecond: 0 });
      if (next <= now) next = next.plus({ days: 1 });
      const day = next.hasSame(now, "day") ? "今天" : "明天";
      return `下次执行：${day} ${next.toFormat("HH:mm")}`;
    },
    openLogin() {
      chrome.runtime.sendMessage({ action: "openLogin" });
    },
  },
};
</script>
