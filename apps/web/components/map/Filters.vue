<script setup lang="ts">
/**
 * Filtry mapy i zarazem legenda kolorów: grupy zdarzeń (z liczbą), zdarzenia bez daty, miejsca przybliżone. Tag: <MapFilters>.
 */
import { MAP_EVENT_GROUPS, type MapEventGroup } from '@rodno/shared';

defineProps<{ counts: Record<MapEventGroup, number> }>();
const groups = defineModel<MapEventGroup[]>('groups', { required: true });
const undated = defineModel<boolean>('undated', { required: true });
const approx = defineModel<boolean>('approx', { required: true });
const emit = defineEmits<{ (e: 'reset'): void }>();

function toggle(g: MapEventGroup): void {
  groups.value = groups.value.includes(g) ? groups.value.filter((x) => x !== g) : [...groups.value, g];
}
</script>

<template>
  <div class="space-y-3">
    <ul class="grid grid-cols-2 gap-1">
      <li v-for="g in MAP_EVENT_GROUPS" :key="g">
        <button
          type="button"
          class="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition"
          :class="groups.includes(g) ? 'bg-slate-50 text-slate-700' : 'text-slate-400 hover:bg-slate-50'"
          :aria-pressed="groups.includes(g)"
          @click="toggle(g)"
        >
          <span
            class="h-3 w-3 shrink-0 rounded-full border-2"
            :style="{ borderColor: MAP_GROUP_COLORS[g], background: groups.includes(g) ? MAP_GROUP_COLORS[g] : 'transparent' }"
          />
          <span class="min-w-0 flex-1 truncate">{{ $t(`map.groups.${g}`) }}</span>
          <span class="shrink-0 tabular-nums text-slate-400">{{ counts[g] }}</span>
        </button>
      </li>
    </ul>
    <label class="flex items-center gap-2 text-xs text-slate-600">
      <input v-model="undated" type="checkbox" class="h-4 w-4 rounded border-slate-300 text-amber-500 focus:ring-amber-300">
      {{ $t('map.undated') }}
    </label>
    <label class="flex items-start gap-2 text-xs text-slate-600">
      <input v-model="approx" type="checkbox" class="mt-0.5 h-4 w-4 rounded border-slate-300 text-amber-500 focus:ring-amber-300">
      <span>{{ $t('map.approx') }}</span>
    </label>
    <button type="button" class="text-xs font-medium text-amber-700 hover:text-amber-900" @click="emit('reset')">
      {{ $t('map.reset') }}
    </button>
  </div>
</template>
