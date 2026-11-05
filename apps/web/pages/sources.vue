<script setup lang="ts">
import type { CitationDto, SourceDto, SourceInput, SourceType } from '@rodno/shared';
import type { TreeSummary } from '~/composables/useApi';

definePageMeta({ middleware: 'auth' });

const { t } = useI18n();
const localePath = useLocalePath();
const router = useRouter();
const api = useApi();
const config = useRuntimeConfig();
const { canEdit } = useAuth();
const { success, error } = useToast();
const { ask } = useConfirm();

const SOURCE_TYPES: SourceType[] = ['parish', 'civil', 'census', 'military', 'newspaper', 'grave', 'website', 'book', 'family', 'other'];

const tree = ref<TreeSummary | null>(null);
const sources = ref<SourceDto[]>([]);
const loading = ref(true);
const q = ref('');
const open = ref<string | null>(null);
const detail = ref<Record<string, CitationDto[]>>({});
const editing = ref<string | null>(null);
const form = ref<SourceInput>({});
const creating = ref(false);

async function load() {
  if (!tree.value) return;
  loading.value = true;
  try {
    sources.value = await api.sources(tree.value.id, q.value.trim());
  } catch {
    error(t('sources.errorLoad'));
  } finally {
    loading.value = false;
  }
}

onMounted(async () => {
  try {
    tree.value = await api.tree(config.public.treeName as string);
  } catch {
    error(t('sources.errorLoad'));
    loading.value = false;
    return;
  }
  await load();
});

let timer: ReturnType<typeof setTimeout> | null = null;
watch(q, () => {
  if (timer) clearTimeout(timer);
  timer = setTimeout(load, 250);
});

async function toggle(s: SourceDto) {
  if (open.value === s.id) {
    open.value = null;
    return;
  }
  open.value = s.id;
  editing.value = null;
  try {
    detail.value[s.id] = (await api.source(s.id)).citations;
  } catch {
    error(t('sources.errorLoad'));
  }
}

function startEdit(s: SourceDto) {
  editing.value = s.id;
  form.value = { title: s.title, author: s.author, type: s.type, repository: s.repository, callNumber: s.callNumber, url: s.url, text: s.text };
}
function startCreate() {
  creating.value = true;
  form.value = { title: '', type: 'parish', repository: '', callNumber: '', url: '', author: '', text: '' };
}

async function saveEdit(s: SourceDto) {
  try {
    const updated = await api.updateSource(s.id, form.value);
    const i = sources.value.findIndex((x) => x.id === s.id);
    if (i >= 0) sources.value[i] = { ...updated, citationCount: s.citationCount };
    editing.value = null;
    success(t('sources.saved'));
  } catch (e) {
    const msg = (e as { data?: { message?: unknown } }).data?.message;
    error(typeof msg === 'string' ? msg : t('sources.errorSave'));
  }
}

async function saveCreate() {
  if (!tree.value) return;
  try {
    await api.createSource({ ...form.value, treeId: tree.value.id });
    creating.value = false;
    success(t('sources.saved'));
    await load();
  } catch (e) {
    const msg = (e as { data?: { message?: unknown } }).data?.message;
    error(typeof msg === 'string' ? msg : t('sources.errorSave'));
  }
}

async function remove(s: SourceDto) {
  const ok = await ask({ title: t('sources.removeSourceTitle'), message: s.title ?? '', confirmLabel: t('common.delete'), danger: true });
  if (!ok) return;
  try {
    await api.removeSource(s.id);
    sources.value = sources.value.filter((x) => x.id !== s.id);
  } catch (e) {
    const msg = (e as { data?: { message?: unknown } }).data?.message;
    error(typeof msg === 'string' ? msg : t('sources.errorSave'));
  }
}

function goPerson(id: string) {
  router.push({ path: localePath('/tree'), query: { p: id } });
}

const input = 'w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none transition focus:border-amber-400 focus:ring-2 focus:ring-amber-100';
</script>

<template>
  <div class="min-h-screen bg-slate-50">
    <header class="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 shadow-sm sm:px-5">
      <div class="flex items-baseline gap-3">
        <span class="text-lg font-bold tracking-tight text-amber-500">{{ config.public.appTitle }}</span>
        <span class="text-sm text-slate-400">{{ $t('sources.pageTitle') }}</span>
      </div>
      <NuxtLink
        :to="localePath('/tree')"
        class="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-500 transition hover:bg-slate-50"
      >
        {{ $t('admin.back') }}
      </NuxtLink>
    </header>

    <main class="mx-auto max-w-3xl px-4 py-6 sm:px-6">
      <div class="mb-4 flex gap-2">
        <input v-model="q" type="search" :class="input" :placeholder="$t('sources.searchPlaceholder')" />
        <button
          v-if="canEdit"
          class="shrink-0 rounded-lg bg-amber-500 px-3 py-2 text-sm font-medium text-white transition hover:bg-amber-600"
          @click="startCreate"
        >
          + {{ $t('sources.newSource') }}
        </button>
      </div>

      <div v-if="creating" class="mb-4 space-y-2 rounded-xl border border-amber-200 bg-white p-3">
        <SourceFields v-model="form" :types="SOURCE_TYPES" />
        <div class="flex justify-end gap-2">
          <button class="rounded-lg px-3 py-1.5 text-sm text-slate-500 hover:bg-slate-100" @click="creating = false">{{ $t('common.cancel') }}</button>
          <button class="rounded-lg bg-amber-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-amber-600" @click="saveCreate">{{ $t('common.save') }}</button>
        </div>
      </div>

      <div v-if="loading" class="py-16 text-center text-slate-400">{{ $t('admin.loading') }}</div>
      <p v-else-if="!sources.length" class="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center text-sm text-slate-400">
        {{ $t('sources.noSources') }}
      </p>

      <ul v-else class="space-y-2">
        <li v-for="s in sources" :key="s.id" class="rounded-xl border border-slate-200 bg-white shadow-sm">
          <button class="flex w-full items-start gap-3 p-3 text-left" @click="toggle(s)">
            <span class="min-w-0 flex-1">
              <span class="block text-sm font-medium text-slate-800">{{ s.title || $t('sources.untitled') }}</span>
              <span class="block text-xs text-slate-500">
                {{ [s.type ? $t(`sources.types.${s.type}`) : null, s.repository, s.callNumber, s.author].filter(Boolean).join(' · ') || '-' }}
              </span>
            </span>
            <span class="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
              {{ $t('sources.citationCount', { n: s.citationCount ?? 0 }, s.citationCount ?? 0) }}
            </span>
          </button>

          <div v-if="open === s.id" class="space-y-3 border-t border-slate-100 p-3">
            <template v-if="editing === s.id">
              <SourceFields v-model="form" :types="SOURCE_TYPES" />
              <div class="flex justify-end gap-2">
                <button class="rounded-lg px-3 py-1.5 text-sm text-slate-500 hover:bg-slate-100" @click="editing = null">{{ $t('common.cancel') }}</button>
                <button class="rounded-lg bg-amber-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-amber-600" @click="saveEdit(s)">{{ $t('common.save') }}</button>
              </div>
            </template>
            <template v-else>
              <a v-if="s.url" :href="s.url" target="_blank" rel="noopener" class="block truncate text-xs text-sky-700 hover:underline">{{ s.url }}</a>
              <p v-if="s.text" class="whitespace-pre-line text-xs text-slate-600">{{ s.text }}</p>
              <div v-if="canEdit" class="flex gap-2">
                <button class="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50" @click="startEdit(s)">
                  {{ $t('common.edit') }}
                </button>
                <button
                  v-if="!s.citationCount"
                  class="rounded-lg px-2.5 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50"
                  @click="remove(s)"
                >
                  {{ $t('common.delete') }}
                </button>
              </div>
            </template>

            <div v-if="detail[s.id]?.length" class="space-y-2">
              <SourceCitationCard v-for="c in detail[s.id]" :key="c.id" :citation="c" show-person @person="goPerson" />
            </div>
          </div>
        </li>
      </ul>
    </main>
  </div>
</template>
