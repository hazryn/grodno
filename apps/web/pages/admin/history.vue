<script setup lang="ts">
import type { ChangeDto, ChangesetDetailDto, ChangesetDto } from '@rodno/shared';
import type { TreeSummary } from '~/composables/useApi';

definePageMeta({ middleware: 'auth' });

const { t, te, locale } = useI18n();
const localePath = useLocalePath();
const route = useRoute();
const router = useRouter();
const api = useApi();
const config = useRuntimeConfig();
const { success, error } = useToast();
const { ask } = useConfirm();

const PAGE = 50;
const tree = ref<TreeSummary | null>(null);
const items = ref<ChangesetDto[]>([]);
const loading = ref(true);
const loadingMore = ref(false);
const hasMore = ref(false);
const open = ref<string | null>(null);
const details = ref<Record<string, ChangesetDetailDto>>({});
const busy = ref<string | null>(null);

const personId = computed(() => (typeof route.query.person === 'string' ? route.query.person : ''));
const personName = computed(() => {
  for (const cs of items.value) {
    const p = cs.people.find((x) => x.id === personId.value);
    if (p) return p.name;
  }
  return '';
});

async function load(more = false) {
  if (!tree.value) return;
  if (more) loadingMore.value = true;
  else loading.value = true;
  try {
    const before = more ? items.value[items.value.length - 1]?.createdAt : undefined;
    const page = await api.history(tree.value.id, { personId: personId.value || undefined, before, limit: PAGE });
    items.value = more ? [...items.value, ...page] : page;
    hasMore.value = page.length === PAGE;
  } catch {
    error(t('history.errorLoad'));
  } finally {
    loading.value = false;
    loadingMore.value = false;
  }
}

onMounted(async () => {
  try {
    tree.value = await api.tree(config.public.treeName as string);
  } catch {
    error(t('history.errorLoad'));
    loading.value = false;
    return;
  }
  await load();
});
watch(personId, () => {
  open.value = null;
  load();
});

async function toggle(cs: ChangesetDto) {
  if (open.value === cs.id) {
    open.value = null;
    return;
  }
  open.value = cs.id;
  if (!details.value[cs.id]) {
    try {
      details.value[cs.id] = await api.historyDetail(cs.id);
    } catch {
      error(t('history.errorLoad'));
    }
  }
}

function actionLabel(cs: ChangesetDto): string {
  const key = `history.actions.${cs.action.replace('.', '_')}`;
  return te(key) ? t(key) : cs.action;
}
function tableLabel(table: string): string {
  const key = `history.tables.${table}`;
  return te(key) ? t(key) : table;
}
const OP_STYLE: Record<ChangeDto['op'], string> = {
  I: 'bg-emerald-100 text-emerald-700',
  U: 'bg-sky-100 text-sky-700',
  D: 'bg-rose-100 text-rose-700',
};

const dayFmt = computed(() => new Intl.DateTimeFormat(locale.value, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
const timeFmt = computed(() => new Intl.DateTimeFormat(locale.value, { hour: '2-digit', minute: '2-digit' }));

/** Zestawy pogrupowane po dniu (najnowsze najpierw). */
const groups = computed(() => {
  const out: Array<{ day: string; items: ChangesetDto[] }> = [];
  for (const cs of items.value) {
    const day = dayFmt.value.format(new Date(cs.createdAt));
    const last = out[out.length - 1];
    if (last?.day === day) last.items.push(cs);
    else out.push({ day, items: [cs] });
  }
  return out;
});

/** Czytelna wartość pola (imiona, daty GEDCOM, obiekty skrócone). */
function show(v: unknown): string {
  if (v === null || v === undefined || v === '') return '-';
  if (Array.isArray(v)) {
    if (v.every((x) => x && typeof x === 'object' && 'full' in x)) return v.map((x) => (x as { full: string }).full).join(', ');
    return v.length ? JSON.stringify(v).slice(0, 160) : '-';
  }
  if (typeof v === 'object') {
    if ('raw' in (v as object)) return String((v as { raw: unknown }).raw ?? '-');
    return JSON.stringify(v).slice(0, 160);
  }
  const s = String(v);
  return s.length > 160 ? `${s.slice(0, 160)}…` : s;
}

async function revert(cs: ChangesetDto) {
  const ok = await ask({
    title: t('history.revertTitle'),
    message: t('history.revertMessage', { action: actionLabel(cs) }),
    confirmLabel: t('history.revert'),
  });
  if (!ok) return;
  busy.value = cs.id;
  try {
    await api.historyRevert(cs.id);
    success(t('history.reverted'));
    details.value = {};
    await load();
  } catch (e: unknown) {
    const status = (e as { statusCode?: number; status?: number }).statusCode ?? (e as { status?: number }).status;
    error(status === 409 ? t('history.conflict') : t('history.errorRevert'));
  } finally {
    busy.value = null;
  }
}

async function restoreBefore(cs: ChangesetDto) {
  const d = details.value[cs.id];
  const ok = await ask({
    title: t('history.restoreTitle'),
    message: t('history.restoreMessage', { count: (d?.laterCount ?? 0) + 1 }),
    confirmLabel: t('history.restore'),
    danger: true,
  });
  if (!ok) return;
  busy.value = cs.id;
  try {
    await api.historyRestoreBefore(cs.id);
    success(t('history.restored'));
    details.value = {};
    open.value = null;
    await load();
  } catch {
    error(t('history.errorRevert'));
  } finally {
    busy.value = null;
  }
}

function clearPerson() {
  router.replace({ query: {} });
}
</script>

<template>
  <div class="min-h-screen bg-slate-50">
    <AdminHeader />

    <main class="mx-auto max-w-3xl px-4 py-6 sm:px-6">
      <div class="mb-4 flex flex-wrap items-center gap-2">
        <h1 class="text-base font-semibold text-slate-800">{{ $t('history.title') }}</h1>
        <span
          v-if="personId"
          class="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800"
        >
          {{ $t('history.onlyPerson', { name: personName || '…' }) }}
          <button class="ml-0.5 text-amber-600 hover:text-amber-900" :aria-label="$t('history.clearFilter')" @click="clearPerson">✕</button>
        </span>
      </div>
      <p class="mb-5 text-xs text-slate-500">{{ $t('history.intro') }}</p>

      <div v-if="loading" class="py-16 text-center text-slate-400">{{ $t('admin.loading') }}</div>

      <p
        v-else-if="!items.length"
        class="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center text-sm text-slate-400"
      >
        {{ $t('history.empty') }}
      </p>

      <template v-else>
        <section v-for="g in groups" :key="g.day" class="mb-6">
          <h2 class="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{{ g.day }}</h2>
          <ul class="space-y-2">
            <li
              v-for="cs in g.items"
              :key="cs.id"
              class="rounded-xl border bg-white shadow-sm"
              :class="cs.revertedById ? 'border-slate-200 opacity-70' : 'border-slate-200'"
            >
              <button class="flex w-full items-start gap-3 p-3 text-left" @click="toggle(cs)">
                <span class="mt-0.5 w-11 shrink-0 text-xs tabular-nums text-slate-400">{{ timeFmt.format(new Date(cs.createdAt)) }}</span>
                <span class="min-w-0 flex-1">
                  <span class="flex flex-wrap items-center gap-1.5">
                    <span class="text-sm font-medium text-slate-800">{{ actionLabel(cs) }}</span>
                    <span v-if="cs.revertedById" class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
                      {{ $t('history.wasReverted') }}
                    </span>
                  </span>
                  <span class="mt-0.5 block text-xs text-slate-500">
                    {{ cs.user?.name ?? $t('history.database') }}
                    · {{ $t('history.changeCount', { n: cs.changeCount }, cs.changeCount) }}
                  </span>
                  <span v-if="cs.people.length" class="mt-1.5 flex flex-wrap gap-1">
                    <NuxtLink
                      v-for="p in cs.people"
                      :key="p.id"
                      :to="{ path: localePath('/tree'), query: { p: p.id } }"
                      class="rounded-full border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600 transition hover:border-amber-300 hover:bg-amber-50"
                      @click.stop
                    >
                      {{ p.name }}
                    </NuxtLink>
                  </span>
                </span>
                <span class="mt-0.5 text-xs text-slate-400">{{ open === cs.id ? '▲' : '▼' }}</span>
              </button>

              <div v-if="open === cs.id" class="border-t border-slate-100 px-3 pb-3 pt-2">
                <div v-if="!details[cs.id]" class="py-4 text-center text-xs text-slate-400">{{ $t('admin.loading') }}</div>
                <template v-else>
                  <ul class="space-y-2">
                    <li v-for="c in details[cs.id].changes" :key="c.id" class="rounded-lg bg-slate-50 p-2">
                      <div class="flex flex-wrap items-center gap-1.5 text-xs">
                        <span class="rounded px-1.5 py-0.5 font-semibold" :class="OP_STYLE[c.op]">{{ $t(`history.op.${c.op}`) }}</span>
                        <span class="text-slate-500">{{ tableLabel(c.table) }}</span>
                        <span class="font-medium text-slate-700">{{ c.summary }}</span>
                      </div>
                      <table v-if="c.op === 'U' && c.fields.length" class="mt-1.5 w-full table-fixed text-[11px]">
                        <tbody>
                          <tr v-for="f in c.fields" :key="f.field" class="align-top">
                            <td class="w-1/4 truncate py-0.5 pr-2 text-slate-400">{{ f.field }}</td>
                            <td class="w-[37.5%] break-words py-0.5 pr-2 text-rose-700 line-through decoration-rose-300">{{ show(f.before) }}</td>
                            <td class="w-[37.5%] break-words py-0.5 text-emerald-700">{{ show(f.after) }}</td>
                          </tr>
                        </tbody>
                      </table>
                    </li>
                  </ul>

                  <div class="mt-3 flex flex-wrap gap-2">
                    <button
                      v-if="!cs.revertedById"
                      class="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                      :disabled="busy === cs.id"
                      @click="revert(cs)"
                    >
                      ↶ {{ $t('history.revert') }}
                    </button>
                    <button
                      class="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-medium text-rose-700 transition hover:bg-rose-50 disabled:opacity-50"
                      :disabled="busy === cs.id"
                      @click="restoreBefore(cs)"
                    >
                      ⏮ {{ $t('history.restore') }}
                    </button>
                  </div>
                </template>
              </div>
            </li>
          </ul>
        </section>

        <div v-if="hasMore" class="text-center">
          <button
            class="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
            :disabled="loadingMore"
            @click="load(true)"
          >
            {{ $t('history.loadMore') }}
          </button>
        </div>
      </template>
    </main>
  </div>
</template>
