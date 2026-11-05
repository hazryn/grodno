<script setup lang="ts">
import type { PersonCard } from '@rodno/shared';

const props = defineProps<{ treeId: string }>();
const emit = defineEmits<{ (e: 'select', id: string): void }>();

const api = useApi();
const q = ref('');
const results = ref<PersonCard[]>([]);
const open = ref(false);
const root = ref<HTMLElement | null>(null);
let timer: ReturnType<typeof setTimeout> | null = null;

// Klik/tap poza polem (także złapanie tła drzewa do przesuwania) albo Esc zamyka wyniki. pointerdown, bo przy przeciąganiu palcem mousedown nie przychodzi.
function onDocDown(e: PointerEvent): void {
  if (root.value && !root.value.contains(e.target as Node)) open.value = false;
}
function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') open.value = false;
}
watch(open, (isOpen) => {
  if (!import.meta.client) return;
  if (isOpen) {
    document.addEventListener('pointerdown', onDocDown);
    document.addEventListener('keydown', onKey);
  } else {
    document.removeEventListener('pointerdown', onDocDown);
    document.removeEventListener('keydown', onKey);
  }
});
onBeforeUnmount(() => {
  if (!import.meta.client) return;
  document.removeEventListener('pointerdown', onDocDown);
  document.removeEventListener('keydown', onKey);
});

watch(q, (value) => {
  if (timer) clearTimeout(timer);
  if (value.trim().length < 2) {
    results.value = [];
    open.value = false;
    return;
  }
  timer = setTimeout(async () => {
    results.value = await api.search(props.treeId, value.trim());
    open.value = true;
  }, 220);
});

function pick(id: string) {
  emit('select', id);
  q.value = '';
  results.value = [];
  open.value = false;
}
</script>

<template>
  <div ref="root" class="relative w-full">
    <input
      v-model="q"
      type="text"
      :placeholder="$t('search.placeholder')"
      class="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm shadow-sm outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-100"
      @focus="open = results.length > 0"
    />
    <div
      v-if="open && results.length"
      class="absolute z-20 mt-1 max-h-96 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl"
    >
      <button
        v-for="r in results"
        :key="r.id"
        class="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-slate-50"
        @click="pick(r.id)"
      >
        <ChatAvatar :photo-url="r.photoUrl" :name="r.displayName || r.name" :sex="r.sex" />
        <span class="min-w-0 flex-1">
          <span class="flex items-center gap-1.5">
            <span class="truncate text-sm font-medium text-slate-700">{{ r.displayName || r.name }}</span>
            <span v-if="r.hypothesis" class="shrink-0 rounded-full border border-dashed border-amber-400 bg-amber-50 px-1.5 text-[10px] font-medium leading-4 text-amber-700" :title="r.hypothesis">{{ $t('tree.hypothesisBadge') }}</span>
          </span>
          <span v-if="r.lifespan" class="block truncate text-xs text-slate-500">{{ r.lifespan }}</span>
          <span v-if="r.birthplace" class="block truncate text-[11px] text-slate-400">⌖ {{ r.birthplace }}</span>
        </span>
      </button>
    </div>
    <div
      v-else-if="open && q.trim().length >= 2"
      class="absolute z-20 mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-400 shadow-xl"
    >
      {{ $t('search.noResults') }}
    </div>
  </div>
</template>
