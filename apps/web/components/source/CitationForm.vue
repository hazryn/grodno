<script setup lang="ts">
import type { CitationDto, IndividualDto, MediaDto, SourceDto, SourceInput, SourceType } from '@rodno/shared';

/** Dodanie lub edycja cytowania przy osobie: czego dotyczy, źródło (istniejące albo nowe), nr aktu, link, transkrypcja, skan z galerii, wiarygodność. Tag: <SourceCitationForm>. */
const props = defineProps<{ person: IndividualDto; citation?: CitationDto | null }>();
const emit = defineEmits<{ (e: 'saved', c: CitationDto): void; (e: 'cancel'): void }>();

const { t } = useI18n();
const api = useApi();
const { error } = useToast();
const { eventLabel } = useDomainLabels();

const SOURCE_TYPES: SourceType[] = ['parish', 'civil', 'census', 'military', 'newspaper', 'grave', 'website', 'book', 'family', 'other'];

const target = ref<string>(props.citation?.eventId ?? 'person');
const source = ref<SourceDto | null>(props.citation?.source ?? null);
const newSource = ref<SourceInput | null>(null);
const page = ref(props.citation?.page ?? '');
const url = ref(props.citation?.url ?? '');
const text = ref(props.citation?.text ?? '');
const mediaId = ref<string | null>(props.citation?.mediaId ?? null);
const quality = ref<string>(props.citation?.quality != null ? String(props.citation.quality) : '');
const saving = ref(false);

// wyszukiwanie źródła
const q = ref('');
const results = ref<SourceDto[]>([]);
const searchOpen = ref(false);
let timer: ReturnType<typeof setTimeout> | null = null;
async function runSearch(v: string) {
  try {
    results.value = (await api.sources(props.person.treeId, v.trim())).slice(0, 12);
  } catch {
    results.value = [];
  }
}
watch(q, (v) => {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    searchOpen.value = true;
    runSearch(v);
  }, 200);
});
function openSearch() {
  searchOpen.value = true;
  if (!results.value.length) runSearch(q.value);
}
function pickSource(s: SourceDto) {
  source.value = s;
  newSource.value = null;
  searchOpen.value = false;
  q.value = '';
}
function startNewSource() {
  newSource.value = { title: q.value.trim(), type: 'parish', repository: '', callNumber: '', url: '' };
  source.value = null;
  searchOpen.value = false;
}

// skany z galerii osoby
const gallery = ref<MediaDto[]>([]);
onMounted(async () => {
  try {
    gallery.value = await api.gallery(props.person.id);
  } catch {
    gallery.value = [];
  }
});

const targets = computed(() => [
  { value: 'person', label: t('sources.general') },
  ...props.person.events.map((e) => ({
    value: e.id,
    label: [eventLabel(e.type), e.date?.raw, e.place?.name].filter(Boolean).join(' · '),
  })),
]);

const canSave = computed(() => !!source.value || !!newSource.value?.title?.trim());

async function save() {
  if (!canSave.value) return;
  saving.value = true;
  const body = {
    individualId: target.value === 'person' ? props.person.id : null,
    eventId: target.value === 'person' ? null : target.value,
    sourceId: source.value?.id ?? null,
    source: source.value ? null : newSource.value,
    page: page.value,
    url: url.value,
    text: text.value,
    mediaId: mediaId.value,
    quality: quality.value === '' ? null : Number(quality.value),
  };
  try {
    const saved = props.citation
      ? await api.updateCitation(props.citation.id, body)
      : await api.createCitation({ ...body, treeId: props.person.treeId } as typeof body);
    emit('saved', saved);
  } catch (e) {
    const msg = (e as { data?: { message?: unknown } }).data?.message;
    error(typeof msg === 'string' ? msg : t('sources.errorSave'));
  } finally {
    saving.value = false;
  }
}

const input = 'w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none transition focus:border-amber-400 focus:ring-2 focus:ring-amber-100';
const label = 'mb-1 block text-xs font-medium text-slate-500';
</script>

<template>
  <div class="space-y-3 rounded-xl border border-amber-200 bg-amber-50/40 p-3">
    <div>
      <label :class="label" for="cf-target">{{ $t('sources.target') }}</label>
      <select id="cf-target" v-model="target" :class="input">
        <option v-for="o in targets" :key="o.value" :value="o.value">{{ o.label }}</option>
      </select>
    </div>

    <div>
      <span :class="label">{{ $t('sources.source') }}</span>
      <div v-if="source" class="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
        <span class="min-w-0 truncate">
          <span class="font-medium text-slate-800">{{ source.title || $t('sources.untitled') }}</span>
          <span v-if="source.repository" class="text-xs text-slate-500"> · {{ source.repository }}</span>
        </span>
        <button class="ml-2 shrink-0 text-xs text-slate-500 hover:text-slate-800" @click="source = null">{{ $t('addRelative.change') }}</button>
      </div>
      <div v-else-if="newSource" class="space-y-2 rounded-lg border border-slate-200 bg-white p-2.5">
        <div class="flex items-center justify-between">
          <span class="text-xs font-semibold text-slate-600">{{ $t('sources.newSource') }}</span>
          <button class="text-xs text-slate-500 hover:text-slate-800" @click="newSource = null">{{ $t('common.cancel') }}</button>
        </div>
        <input v-model="newSource.title" :class="input" :placeholder="$t('sources.titlePlaceholder')" />
        <select v-model="newSource.type" :class="input">
          <option v-for="st in SOURCE_TYPES" :key="st" :value="st">{{ $t(`sources.types.${st}`) }}</option>
        </select>
        <input v-model="newSource.repository" :class="input" :placeholder="$t('sources.repositoryPlaceholder')" />
        <input v-model="newSource.callNumber" :class="input" :placeholder="$t('sources.callNumberPlaceholder')" />
        <input v-model="newSource.url" :class="input" :placeholder="$t('sources.urlPlaceholder')" />
      </div>
      <div v-else class="relative">
        <input
          v-model="q"
          :class="input"
          :placeholder="$t('sources.searchSource')"
          @focus="openSearch"
        />
        <div v-if="searchOpen" class="fixed inset-0 z-10" @click="searchOpen = false" />
        <ul v-if="searchOpen" class="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 text-sm shadow-lg">
          <li v-for="s in results" :key="s.id">
            <button class="block w-full px-3 py-1.5 text-left hover:bg-slate-50" @click="pickSource(s)">
              <span class="font-medium text-slate-800">{{ s.title || $t('sources.untitled') }}</span>
              <span v-if="s.repository" class="text-xs text-slate-500"> · {{ s.repository }}</span>
              <span class="text-xs text-slate-400"> ({{ s.citationCount ?? 0 }})</span>
            </button>
          </li>
          <li class="border-t border-slate-100">
            <button class="block w-full px-3 py-1.5 text-left font-medium text-amber-700 hover:bg-amber-50" @click="startNewSource">
              + {{ $t('sources.createNew') }}<template v-if="q.trim()">: „{{ q.trim() }}”</template>
            </button>
          </li>
        </ul>
      </div>
    </div>

    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div>
        <label :class="label" for="cf-page">{{ $t('sources.page') }}</label>
        <input id="cf-page" v-model="page" :class="input" :placeholder="$t('sources.pagePlaceholder')" />
      </div>
      <div>
        <label :class="label" for="cf-quality">{{ $t('sources.qualityLabel') }}</label>
        <select id="cf-quality" v-model="quality" :class="input">
          <option value="">-</option>
          <option v-for="n in [3, 2, 1, 0]" :key="n" :value="String(n)">{{ $t(`sources.quality.q${n}`) }}</option>
        </select>
      </div>
    </div>
    <div>
      <label :class="label" for="cf-url">{{ $t('sources.link') }}</label>
      <input id="cf-url" v-model="url" :class="input" placeholder="https://…" />
    </div>
    <div>
      <label :class="label" for="cf-text">{{ $t('sources.transcription') }}</label>
      <textarea id="cf-text" v-model="text" rows="4" :class="input" />
    </div>

    <div v-if="gallery.length">
      <span :class="label">{{ $t('sources.scan') }}</span>
      <div class="flex gap-2 overflow-x-auto pb-1">
        <button
          class="flex h-16 w-12 shrink-0 items-center justify-center rounded border text-[10px] text-slate-400"
          :class="mediaId === null ? 'border-amber-400 ring-2 ring-amber-200' : 'border-slate-200'"
          @click="mediaId = null"
        >
          {{ $t('sources.noScan') }}
        </button>
        <button
          v-for="m in gallery"
          :key="m.id"
          class="shrink-0 rounded border"
          :class="mediaId === m.id ? 'border-amber-400 ring-2 ring-amber-200' : 'border-slate-200'"
          :title="m.caption || m.title || ''"
          @click="mediaId = m.id"
        >
          <img :src="m.url ?? ''" alt="" class="h-16 w-12 rounded object-cover" />
        </button>
      </div>
    </div>

    <div class="flex justify-end gap-2">
      <button class="rounded-lg px-3 py-1.5 text-sm font-medium text-slate-500 transition hover:bg-slate-100" @click="emit('cancel')">
        {{ $t('common.cancel') }}
      </button>
      <button
        class="rounded-lg bg-amber-500 px-3 py-1.5 text-sm font-medium text-white transition hover:bg-amber-600 disabled:opacity-50"
        :disabled="!canSave || saving"
        @click="save"
      >
        {{ saving ? $t('common.saving') : $t('common.save') }}
      </button>
    </div>
  </div>
</template>
