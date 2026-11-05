<script setup lang="ts">
/**
 * Zakres lat (podwójny suwak) z odtwarzaniem „migracji w czasie”: przycisk play przesuwa koniec zakresu od początku do końca, więc na mapie przybywa kolejnych zdarzeń. Tag: <MapTimeline>.
 */
const props = defineProps<{ min: number; max: number }>();
const range = defineModel<[number, number]>({ required: true });

const playing = ref(false);
let timer: ReturnType<typeof setInterval> | null = null;

const step = computed(() => Math.max(1, Math.round((props.max - props.min) / 120)));

function setFrom(v: number): void {
  range.value = [Math.min(v, range.value[1]), range.value[1]];
}
function setTo(v: number): void {
  range.value = [range.value[0], Math.max(v, range.value[0])];
}
function stop(): void {
  playing.value = false;
  if (timer) clearInterval(timer);
  timer = null;
}
function play(): void {
  if (playing.value) return stop();
  const from = range.value[0];
  // Start od początku zakresu (albo od nowa, gdy już jesteśmy na końcu).
  range.value = [from, Math.min(props.max, from + step.value)];
  playing.value = true;
  timer = setInterval(() => {
    const next = range.value[1] + step.value;
    if (next >= props.max) {
      range.value = [range.value[0], props.max];
      stop();
    } else range.value = [range.value[0], next];
  }, 180);
}
onBeforeUnmount(stop);

const pct = (v: number): number => (props.max > props.min ? ((v - props.min) / (props.max - props.min)) * 100 : 0);
</script>

<template>
  <div class="flex items-center gap-3">
    <button
      type="button"
      class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-500 text-white shadow transition hover:bg-amber-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
      :title="playing ? $t('map.pause') : $t('map.play')"
      :aria-label="playing ? $t('map.pause') : $t('map.play')"
      @click="play"
    >
      <svg v-if="!playing" viewBox="0 0 24 24" fill="currentColor" class="ml-0.5 h-4 w-4"><path d="M8 5.14v13.72a1 1 0 0 0 1.5.86l11-6.86a1 1 0 0 0 0-1.72l-11-6.86A1 1 0 0 0 8 5.14Z" /></svg>
      <svg v-else viewBox="0 0 24 24" fill="currentColor" class="h-4 w-4"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /></svg>
    </button>
    <div class="min-w-0 flex-1">
      <div class="flex justify-between text-xs font-semibold tabular-nums text-slate-700">
        <span>{{ range[0] }}</span>
        <span class="text-[11px] font-medium uppercase tracking-wide text-slate-400">{{ $t('map.years') }}</span>
        <span>{{ range[1] }}</span>
      </div>
      <div class="dual relative h-7">
        <div class="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-slate-200" />
        <div
          class="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-amber-400"
          :style="{ left: `${pct(range[0])}%`, right: `${100 - pct(range[1])}%` }"
        />
        <input
          type="range"
          :min="min"
          :max="max"
          :value="range[0]"
          :aria-label="$t('map.yearFrom')"
          @input="setFrom(Number(($event.target as HTMLInputElement).value))"
        >
        <input
          type="range"
          :min="min"
          :max="max"
          :value="range[1]"
          :aria-label="$t('map.yearTo')"
          @input="setTo(Number(($event.target as HTMLInputElement).value))"
        >
      </div>
    </div>
  </div>
</template>

<style scoped>
.dual input[type='range'] {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  background: transparent;
  pointer-events: none;
  appearance: none;
  -webkit-appearance: none;
}
.dual input[type='range']::-webkit-slider-thumb {
  pointer-events: auto;
  -webkit-appearance: none;
  height: 22px;
  width: 22px;
  border-radius: 9999px;
  background: #fff;
  border: 2px solid #f59e0b;
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.2);
  cursor: grab;
}
.dual input[type='range']::-moz-range-thumb {
  pointer-events: auto;
  height: 18px;
  width: 18px;
  border-radius: 9999px;
  background: #fff;
  border: 2px solid #f59e0b;
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.2);
  cursor: grab;
}
.dual input[type='range']::-webkit-slider-runnable-track {
  background: transparent;
}
.dual input[type='range']::-moz-range-track {
  background: transparent;
}
</style>
