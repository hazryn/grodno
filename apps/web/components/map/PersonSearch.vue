<script setup lang="ts">
/**
 * Wyszukiwarka na mapie: wpisany tekst filtruje markery (imię, nazwisko, fragment), a wybór osoby z listy pokazuje jej trasę życia. Tag: <MapPersonSearch>.
 */
import type { MapPersonDto } from '@rodno/shared';

const props = defineProps<{
  people: MapPersonDto[];
  /** Imiona i nazwiska po foldText (ten sam porządek co people). */
  folded: string[];
  matching: number;
}>();
const query = defineModel<string>({ required: true });
const emit = defineEmits<{ (e: 'pick', personIdx: number): void }>();

const open = ref(false);
const active = ref(0);
const root = ref<HTMLElement | null>(null);

const suggestions = computed(() => {
  const words = foldText(query.value).split(/\s+/).filter(Boolean);
  if (!words.length || query.value.trim().length < 2) return [];
  const out: number[] = [];
  for (let i = 0; i < props.folded.length && out.length < 8; i++) {
    const f = props.folded[i];
    if (words.every((w) => f.includes(w))) out.push(i);
  }
  return out;
});

watch(query, () => {
  active.value = 0;
  open.value = true;
});

function pick(i: number): void {
  emit('pick', i);
  open.value = false;
}
function onKey(e: KeyboardEvent): void {
  if (!suggestions.value.length) return;
  if (e.key === 'ArrowDown') {
    active.value = (active.value + 1) % suggestions.value.length;
    e.preventDefault();
  } else if (e.key === 'ArrowUp') {
    active.value = (active.value - 1 + suggestions.value.length) % suggestions.value.length;
    e.preventDefault();
  } else if (e.key === 'Enter') {
    pick(suggestions.value[active.value]);
  } else if (e.key === 'Escape') open.value = false;
}
function onBlur(e: FocusEvent): void {
  if (!root.value?.contains(e.relatedTarget as Node | null)) open.value = false;
}
</script>

<template>
  <div ref="root" class="relative" @focusout="onBlur">
    <div class="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 shadow-md focus-within:ring-2 focus-within:ring-amber-300">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" class="h-4 w-4 shrink-0 text-slate-400">
        <path stroke-linecap="round" stroke-linejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
      </svg>
      <input
        v-model="query"
        type="search"
        class="min-w-0 flex-1 bg-transparent py-2.5 text-base text-slate-700 outline-none placeholder:text-slate-400 sm:text-sm"
        :placeholder="$t('map.searchPlaceholder')"
        :aria-label="$t('map.searchPlaceholder')"
        autocomplete="off"
        @focus="open = true"
        @keydown="onKey"
      >
      <span v-if="query.trim().length >= 2" class="shrink-0 text-xs text-slate-400">{{ $t('map.matching', { n: matching }) }}</span>
    </div>
    <ul
      v-if="open && suggestions.length"
      class="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg"
      role="listbox"
    >
      <li v-for="(i, k) in suggestions" :key="people[i].id">
        <button
          type="button"
          class="flex w-full items-baseline gap-2 px-3 py-2 text-left text-sm transition"
          :class="k === active ? 'bg-amber-50' : 'hover:bg-slate-50'"
          @mousedown.prevent
          @click="pick(i)"
        >
          <span class="min-w-0 flex-1 truncate text-slate-700">{{ people[i].name }}</span>
          <span v-if="people[i].lifespan" class="shrink-0 text-xs tabular-nums text-slate-400">{{ people[i].lifespan }}</span>
        </button>
      </li>
    </ul>
  </div>
</template>
