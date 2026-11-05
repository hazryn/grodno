<script setup lang="ts">
import type { Bundle, IndividualDto, PersonCard } from '@rodno/shared';

/** Scalanie dwóch rekordów tej samej osoby: porównanie obok siebie, wybór rekordu, który zostaje, i głównego imienia. Tag: <PersonMergeDialog>. */
const props = defineProps<{
  /** Para do porównania; `b` puste = wybór drugiej osoby z drzewa. */
  pair: { aId: string; bId: string | null } | null;
  treeId: string;
}>();
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'merged', keptId: string): void;
}>();

const { t } = useI18n();
const api = useApi();
const { success, error } = useToast();

interface Side {
  person: IndividualDto;
  bundle: Bundle;
}
const sides = ref<[Side | null, Side | null]>([null, null]);
const loading = ref(false);
const SIDES = [0, 1] as const;
const keepIdx = ref<0 | 1>(0);
const nameFrom = ref<0 | 1>(0);
const saving = ref(false);

async function loadSide(id: string): Promise<Side> {
  const [person, bundle] = await Promise.all([api.individual(id), api.bundle(id)]);
  return { person, bundle };
}

async function load(aId: string, bId: string | null) {
  loading.value = true;
  try {
    sides.value = [await loadSide(aId), bId ? await loadSide(bId) : null];
    keepIdx.value = 0;
    nameFrom.value = 0;
  } catch {
    error(t('merge.errorLoad'));
  } finally {
    loading.value = false;
  }
}

watch(
  () => props.pair,
  (p) => {
    sides.value = [null, null];
    if (p) load(p.aId, p.bId);
  },
  { immediate: true },
);

async function pickOther(card: PersonCard) {
  if (card.id === props.pair?.aId) return;
  try {
    sides.value = [sides.value[0], await loadSide(card.id)];
  } catch {
    error(t('merge.errorLoad'));
  }
}

const name = (c: PersonCard | null | undefined) => c?.displayName || c?.name || '-';
const event = (s: Side, type: 'birth' | 'death') => {
  const e = s.person[type];
  return [e?.date?.raw, e?.place?.name].filter(Boolean).join(', ') || '-';
};
const spouses = (s: Side) => s.bundle.unions.map((u) => u.spouse).filter((x): x is PersonCard => !!x).map(name).join(', ') || '-';
const childCount = (s: Side) => s.bundle.unions.reduce((n, u) => n + u.children.length, 0);

const rows = computed(() => {
  const [a, b] = sides.value;
  if (!a) return [];
  const val = (fn: (s: Side) => string | number) => [fn(a), b ? fn(b) : ''] as const;
  return [
    { label: t('merge.name'), v: val((s) => s.person.primaryName) },
    { label: t('merge.birth'), v: val((s) => event(s, 'birth')) },
    { label: t('merge.death'), v: val((s) => event(s, 'death')) },
    { label: t('merge.father'), v: val((s) => name(s.bundle.father)) },
    { label: t('merge.mother'), v: val((s) => name(s.bundle.mother)) },
    { label: t('merge.spouses'), v: val(spouses) },
    { label: t('merge.children'), v: val(childCount) },
    { label: t('merge.events'), v: val((s) => s.person.events.length) },
    { label: t('merge.source'), v: val((s) => (s.person.xref ? `GEDCOM ${s.person.xref}` : t('merge.addedLater'))) },
  ];
});

async function merge() {
  const [a, b] = sides.value;
  if (!a || !b) return;
  const keep = keepIdx.value === 0 ? a : b;
  const other = keepIdx.value === 0 ? b : a;
  saving.value = true;
  try {
    const res = await api.mergePeople(keep.person.id, other.person.id, nameFrom.value === keepIdx.value ? 'keep' : 'other');
    if (res.warnings.length) error(res.warnings.join(' '));
    else success(t('merge.done'));
    emit('merged', res.keptId);
  } catch (e) {
    const msg = (e as { data?: { message?: unknown } }).data?.message;
    error(typeof msg === 'string' ? msg : t('merge.errorSave'));
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <CommonModal :open="!!pair" :title="$t('merge.title')" max-width="max-w-3xl" @close="emit('close')">
    <div class="overflow-y-auto px-5 py-4">
      <div v-if="loading" class="py-10 text-center text-sm text-slate-400">{{ $t('admin.loading') }}</div>

      <template v-else-if="sides[0]">
        <p class="mb-3 text-xs text-slate-500">{{ $t('merge.intro') }}</p>

        <div v-if="!sides[1]" class="mb-4">
          <PersonPicker :tree-id="treeId" :placeholder="$t('merge.pickOther')" @select="pickOther" />
        </div>

        <div class="overflow-x-auto">
          <table class="w-full min-w-[480px] table-fixed text-sm">
            <thead>
              <tr>
                <th class="w-28" />
                <th v-for="(s, i) in sides" :key="i" class="px-2 pb-2 text-left align-bottom">
                  <div v-if="s" class="flex items-center gap-2">
                    <img
                      v-if="s.person.photoUrl || s.person.docPhotoUrl"
                      :src="(s.person.photoUrl || s.person.docPhotoUrl)!"
                      alt=""
                      class="h-10 w-10 shrink-0 rounded-full object-cover"
                    />
                    <span class="truncate font-semibold text-slate-800">{{ s.person.primaryName }}</span>
                  </div>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="r in rows" :key="r.label" class="border-t border-slate-100 align-top">
                <td class="py-1.5 pr-2 text-xs text-slate-400">{{ r.label }}</td>
                <td
                  v-for="(v, i) in r.v"
                  :key="i"
                  class="break-words px-2 py-1.5 text-xs"
                  :class="sides[1] && r.v[0] !== r.v[1] ? 'text-slate-800' : 'text-slate-500'"
                >
                  {{ v }}
                </td>
              </tr>
              <tr v-if="sides[1]" class="border-t border-slate-200">
                <td class="py-2 pr-2 text-xs font-medium text-slate-500">{{ $t('merge.keep') }}</td>
                <td v-for="i in SIDES" :key="i" class="px-2 py-2">
                  <label class="flex items-center gap-1.5 text-xs text-slate-700">
                    <input v-model="keepIdx" type="radio" :value="i" class="text-amber-500 focus:ring-amber-300" />
                    {{ $t('merge.keepThis') }}
                  </label>
                </td>
              </tr>
              <tr v-if="sides[1]">
                <td class="py-2 pr-2 text-xs font-medium text-slate-500">{{ $t('merge.mainName') }}</td>
                <td v-for="i in SIDES" :key="i" class="px-2 py-2">
                  <label class="flex items-center gap-1.5 text-xs text-slate-700">
                    <input v-model="nameFrom" type="radio" :value="i" class="text-amber-500 focus:ring-amber-300" />
                    {{ sides[i]?.person.primaryName }}
                  </label>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="sides[1]" class="mt-3 text-xs text-slate-500">{{ $t('merge.explain') }}</p>
      </template>
    </div>

    <template #footer>
      <div class="flex justify-end gap-2">
        <button class="rounded-lg px-3 py-2 text-sm font-medium text-slate-500 transition hover:bg-slate-100" @click="emit('close')">
          {{ $t('common.cancel') }}
        </button>
        <button
          class="rounded-lg bg-amber-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-amber-600 disabled:opacity-50"
          :disabled="!sides[1] || saving"
          @click="merge"
        >
          {{ saving ? $t('common.saving') : $t('merge.confirm') }}
        </button>
      </div>
    </template>
  </CommonModal>
</template>
