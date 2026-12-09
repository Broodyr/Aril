<template>
  <div class="send-coins">
    <a class="send-coins__row" @click="isOpen = true">
      <div>
        <p class="send-coins__title">Coins</p>
        <p class="send-coins__counts">{{ counts }}</p>
      </div>
      <switch-arrow />
    </a>

    <app-dialog v-model="isOpen">
      <div class="send-coins__dialog">
        <h2>Your coins</h2>
        <p class="send-coins__intro">
          A coin set to "Don't spend" stays out of every send, including Max,
          until you turn this back off. The setting stays on this device.
        </p>
        <p v-if="assetCount" class="send-coins__intro">
          Coins with inscriptions or runes are never spent as plain BTC, which
          would give the asset away. "Free the BTC" splits one: the asset keeps
          a small output, the rest becomes spendable, and every output goes to a
          fresh address of this account.
        </p>
        <div
          v-for="coin in sortedCoins"
          :key="`${coin.txid}:${coin.index}`"
          class="send-coins__coin"
        >
          <div class="send-coins__coin-info">
            <p class="send-coins__coin-amount">
              {{ toCoin(coin.value) }} <span>{{ symbol }}</span>
            </p>
            <p class="send-coins__coin-place">{{ placeOf(coin) }}</p>
            <p v-if="coin.inscriptions?.length" class="send-coins__coin-flag">
              Carries
              {{
                coin.inscriptions
                  .map(i => `inscription #${i.number}`)
                  .join(', ')
              }}.
            </p>
            <p v-if="coin.runesUnchecked" class="send-coins__coin-flag">
              This address holds too many coins with runes to check them all, so
              this coin may carry runes too.
            </p>
            <p v-else-if="coin.carriesRunes" class="send-coins__coin-flag">
              Carries runes.
            </p>
            <p
              v-else-if="coin.localAsset && !coin.inscriptions?.length"
              class="send-coins__coin-flag"
            >
              Holds an inscription or runes that this wallet split off.
            </p>
            <p
              v-else-if="coin.possibleDust && !isAssetCoin(coin)"
              class="send-coins__coin-flag"
            >
              Possible dust: a small coin on an address you had already used.
              Spending it with other coins can publicly link those addresses.
            </p>
            <p v-if="coin.keyPublic" class="send-coins__coin-flag">
              Its public key is out: the address has spent before, or a site
              read the key or had you sign with it. Move it to a fresh address
              to hide the key again.
            </p>
            <p v-if="unfreeable[outpoint(coin)]" class="send-coins__coin-flag">
              {{ unfreeable[outpoint(coin)] }}
            </p>
          </div>
          <base-button
            v-if="freeable[outpoint(coin)]"
            class="send-coins__coin-free"
            :title="`Free ${toCoin(freeable[outpoint(coin)])} ${symbol}`"
            :click="() => emit('free', coin)"
          />
          <label v-else-if="!isAssetCoin(coin)" class="send-coins__coin-hold">
            <span>Don't spend</span>
            <base-switch
              :is-checked="coin.held"
              @update:check="emit('update:held', coin, $event)"
            />
          </label>
        </div>
        <p v-if="!coins.length" class="send-coins__intro">No coins to show.</p>
      </div>
    </app-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { fromBase } from '@enkryptcom/utils';
import AppDialog from '@action/components/app-dialog/index.vue';
import BaseSwitch from '@action/components/switch/index.vue';
import BaseButton from '@action/components/base-button/index.vue';
import { isAssetCoin } from '../../../libs/tx-plan';
import SwitchArrow from '@action/icons/header/switch_arrow.vue';
import { formatFloatingPointValue } from '@/libs/utils/number-formatter';
import { WalletCoin } from '../../../types';

const props = defineProps<{
  coins: WalletCoin[];
  decimals: number;
  symbol: string;
  /** sats a split would free, by outpoint; absent when it can't */
  freeable: Record<string, number>;
  /** why a locked coin can't be freed, by outpoint */
  unfreeable: Record<string, string>;
}>();
const emit = defineEmits<{
  (e: 'update:held', coin: WalletCoin, held: boolean): void;
  (e: 'free', coin: WalletCoin): void;
}>();

const outpoint = (coin: WalletCoin) => `${coin.txid}:${coin.index}`;
const assetCount = computed(() => props.coins.filter(isAssetCoin).length);

const isOpen = ref(false);

const toCoin = (sats: number) =>
  formatFloatingPointValue(fromBase(String(sats), props.decimals)).value;

const placeOf = (coin: WalletCoin) => {
  const short = `${coin.address.slice(0, 8)}…${coin.address.slice(-6)}`;
  if (!coin.hdPath) return short;
  const chain = coin.hdPath.change === 1 ? 'Change' : 'Receive';
  return `${chain} #${coin.hdPath.index} · ${short}`;
};

// What needs a decision first, then largest first.
const needsDecision = (c: WalletCoin) =>
  Number(!!props.freeable[outpoint(c)] || (c.possibleDust && !isAssetCoin(c)));
const sortedCoins = computed(() =>
  [...props.coins].sort(
    (a, b) => needsDecision(b) - needsDecision(a) || b.value - a.value,
  ),
);

const counts = computed(() => {
  const assets = assetCount.value;
  const held = props.coins.filter(c => c.held && !isAssetCoin(c)).length;
  const dust = props.coins.filter(
    c => c.possibleDust && !isAssetCoin(c) && !c.held,
  ).length;
  const exposed = props.coins.filter(c => c.keyPublic).length;
  const parts = [`${props.coins.length - assets - held} spendable`];
  if (exposed) parts.push(`${exposed} with public key`);
  if (dust) parts.push(`${dust} possible dust`);
  if (held) parts.push(`${held} on hold`);
  if (assets) parts.push(`${assets} with inscriptions or runes`);
  return parts.join(' · ');
});
</script>

<style lang="less" scoped>
@import '@action/styles/theme.less';

.send-coins {
  margin: 4px 24px 8px 24px;

  p {
    margin: 0;
  }

  &__row {
    min-height: 48px;
    box-sizing: border-box;
    border: 1.5px solid rgba(98, 126, 234, 0.15);
    border-radius: 14px;
    padding: 8px 16px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    background: @primaryBg;
    cursor: pointer;
    text-decoration: none;
    transition: all 200ms ease-in-out;
    box-shadow: 0 2px 8px rgba(98, 126, 234, 0.06);

    &:hover {
      border-color: rgba(98, 126, 234, 0.25);
      background: rgba(98, 126, 234, 0.02);
    }
  }

  &__title {
    font-weight: 600;
    font-size: 14px;
    line-height: 20px;
    letter-spacing: 0.1px;
    color: @primaryLabel;
  }

  &__counts {
    font-size: 12px;
    line-height: 16px;
    color: @secondaryLabel;
  }

  // teleported out of .send-coins, so its rules above don't reach in here
  &__dialog {
    padding: 16px;

    p,
    h2 {
      margin: 0;
    }

    h2 {
      font-weight: 700;
      font-size: 20px;
      line-height: 28px;
      color: @primaryLabel;
    }
  }

  &__intro {
    font-size: 13px;
    line-height: 18px;
    color: @secondaryLabel;
    padding: 4px 0 12px 0;
  }

  &__coin {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    padding: 10px 0;
    border-top: 1px solid @gray02;

    &-info {
      min-width: 0;
    }

    &-amount {
      font-weight: 600;
      font-size: 14px;
      line-height: 20px;
      color: @primaryLabel;

      span {
        font-variant: small-caps;
        font-weight: 500;
        color: @secondaryLabel;
      }
    }

    &-place {
      font-size: 12px;
      line-height: 16px;
      color: @secondaryLabel;
    }

    &-flag {
      font-size: 12px;
      line-height: 16px;
      color: @warningText;
      padding-top: 2px;
    }

    &-hold {
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 4px;
      font-size: 11px;
      line-height: 14px;
      color: @secondaryLabel;
      cursor: pointer;
    }

    // base-button's label is absolutely positioned: give it a width
    &-free {
      flex-shrink: 0;
      width: 156px;
      height: 32px;
      line-height: 32px;
      font-size: 12px;
      white-space: nowrap;
    }
  }
}
</style>
