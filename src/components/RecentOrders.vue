<template>
        <div class="section-heading">
          <div>
            <h2>最近订单</h2>
            <p>仅显示京东价保有效期内的商品</p>
          </div>
          <a href="https://order.jd.com/center/list.action" target="_blank" rel="noopener noreferrer">查看全部订单</a>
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
                target="_blank" rel="noopener noreferrer"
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
                <a class="good-name" :href="productUrl(good)" target="_blank" rel="noopener noreferrer">
                  {{ good.name }}
                </a>
                <div class="price-line">
                  <span>下单价 ¥{{ formatMoney(good.order_price) }}</span>
                  <span v-if="currentPrice(good, prices) !== null">
                    当前价 ¥{{ formatMoney(currentPrice(good, prices)) }}
                  </span>
                  <span v-else class="muted">等待价格刷新</span>
                </div>

                <div v-if="priceDifference(good, prices) > 0" class="protection-row">
                  <span class="price-drop">
                    已降 ¥{{ formatMoney(priceDifference(good, prices)) }}
                  </span>
                  <a
                    class="protection-button"
                    href="https://pcsitepp-fm.jd.com/rest/pricepro/priceapply"
                    target="_blank" rel="noopener noreferrer"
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

<script setup>
import { currentPrice, priceDifference, formatMoney, productUrl, normalizeImageUrl } from '../popup/view-model.js'
defineProps({ orders: { type: Array, required: true }, prices: { type: Object, required: true }, loadingOrders: Boolean })
function hideBrokenImage(event) { if (event?.target) event.target.style.display = 'none' }
</script>
