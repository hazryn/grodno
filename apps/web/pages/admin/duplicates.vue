<script setup lang="ts">
import type { DuplicatePairDto, PersonCard } from '@rodno/shared';
import type { TreeSummary } from '~/composables/useApi';

definePageMeta({ middleware: 'auth' });

const { t } = useI18n();
const localePath = useLocalePath();
const api = useApi();
const config = useRuntimeConfig();
const { success, error } = useToast();

const tree = ref<TreeSummary | null>(null);
const pairs = ref<DuplicatePairDto[]>([]);
const loading = ref(true);
const mergePair = ref<{ aId: string; bId: string | null } | null>(null);

async function load() {
  loading.value = true;
  try {
    tree.value ??= await api.tree(config.public.treeName as string);
    pairs.value = await api.duplicates(tree.value.id);
  } catch {
    error(t('duplicates.errorLoad'));
  } finally {
    loading.value = false;
  }
}
onMounted(load);

const key = (p: DuplicatePairDto) => `${p.a.id}:${p.b.id}`;

async function dismiss(p: DuplicatePairDto) {
  if (!tree.value) return;
  try {
    await api.dismissDuplicate(tree.value.id, p.a.id, p.b.id);
    pairs.value = pairs.value.filter((x) => key(x) !== key(p));
    success(t('duplicates.dismissed'));
  } catch {
    error(t('duplicates.errorDismiss'));
  }
}

function onMerged() {
  mergePair.value = null;
  load();
}

const sub = (c: PersonCard) => [c.lifespan, c.birthplaceFull || c.birthplace].filter(Boolean).join(' · ');
</script>

<template>
  <div class="min-h-screen bg-slate-50">
    <AdminHeader />

    <main class="mx-auto max-w-3xl px-4 py-6 sm:px-6">
      <h1 class="mb-1 text-base font-semibold text-slate-800">{{ $t('duplicates.title') }}</h1>
      <p class="mb-5 text-xs text-slate-500">{{ $t('duplicates.intro') }}</p>

      <div v-if="loading" class="py-16 text-center text-slate-400">{{ $t('admin.loading') }}</div>

      <p
        v-else-if="!pairs.length"
        class="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center text-sm text-slate-400"
      >
        {{ $t('duplicates.empty') }}
      </p>

      <ul v-else class="space-y-3">
        <li v-for="p in pairs" :key="key(p)" class="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <NuxtLink
              v-for="c in [p.a, p.b]"
              :key="c.id"
              :to="{ path: localePath('/tree'), query: { p: c.id } }"
              class="flex min-w-0 items-center gap-2.5 rounded-lg border border-slate-100 p-2 transition hover:border-amber-200 hover:bg-amber-50/40"
            >
              <img
                v-if="c.photoUrl || c.docPhotoUrl"
                :src="(c.photoUrl || c.docPhotoUrl)!"
                alt=""
                class="h-10 w-10 shrink-0 rounded-full object-cover"
              />
              <span v-else class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-sm text-slate-400">
                {{ (c.name || '?').charAt(0) }}
              </span>
              <span class="min-w-0">
                <span class="flex items-center gap-1.5">
                  <span class="truncate text-sm font-medium text-slate-800">{{ c.displayName || c.name }}</span>
                  <span v-if="c.hypothesis" class="shrink-0 rounded-full border border-dashed border-amber-400 bg-amber-50 px-1.5 text-[10px] font-medium leading-4 text-amber-700" :title="c.hypothesis">{{ $t('tree.hypothesisBadge') }}</span>
                </span>
                <span class="block truncate text-xs text-slate-500">{{ sub(c) || '-' }}</span>
                <span v-if="c.xref" class="block text-[10px] text-slate-400">GEDCOM {{ c.xref }}</span>
              </span>
            </NuxtLink>
          </div>

          <div class="mt-2.5 flex flex-wrap items-center gap-1.5">
            <span
              v-for="r in p.reasons"
              :key="r"
              class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600"
            >
              {{ $t(`duplicates.reasons.${r}`) }}
            </span>
            <span class="ml-auto flex gap-2">
              <button
                class="rounded-lg px-2.5 py-1 text-xs font-medium text-slate-500 transition hover:bg-slate-100"
                @click="dismiss(p)"
              >
                {{ $t('duplicates.notDuplicate') }}
              </button>
              <button
                class="rounded-lg bg-amber-500 px-2.5 py-1 text-xs font-medium text-white transition hover:bg-amber-600"
                @click="mergePair = { aId: p.a.id, bId: p.b.id }"
              >
                {{ $t('duplicates.compare') }}
              </button>
            </span>
          </div>
        </li>
      </ul>
    </main>

    <PersonMergeDialog v-if="tree" :pair="mergePair" :tree-id="tree.id" @close="mergePair = null" @merged="onMerged" />
  </div>
</template>
