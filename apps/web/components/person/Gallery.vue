<script setup lang="ts">
import VueEasyLightbox from 'vue-easy-lightbox';
import { type GedcomDateValue, type IndividualDto, type MediaDto, type MediaTagDto } from '@rodno/shared';

/**
 * Galeria osoby. Tryby: edycja (sort/upload/opis/oznaczanie/avatar/usuwanie), `readonly` (tylko podgląd + lightbox), `preview` (read-only, max 2 rzędy + „Otwórz galerię"). We wszystkich trybach można pobrać plik w pełnej rozdzielczości.
 * Tag: <PersonGallery>.
 */
const props = withDefaults(
  defineProps<{ person: IndividualDto; readonly?: boolean; preview?: boolean }>(),
  { readonly: false, preview: false },
);
const emit = defineEmits<{ (e: 'avatar-changed', person: IndividualDto): void }>();

const api = useApi();
const { success, error } = useToast();
const { ask } = useConfirm();
const { t } = useI18n();
const { formatDate } = useDomainLabels();

const items = ref<MediaDto[]>([]);
const loading = ref(true);
const uploading = ref(false);

// tryby tylko-do-odczytu
const isReadonly = computed(() => props.readonly || props.preview);
/** Zdjęcie z galerii innej osoby, pokazane tu, bo ta osoba jest na nim oznaczona (bez usuwania i sortowania). */
const isForeign = (m: MediaDto) => !!m.ownerId && m.ownerId !== props.person.id;
const PREVIEW_MAX = 6; // 2 rzędy × 3
const visibleItems = computed(() => (props.preview ? items.value.slice(0, PREVIEW_MAX) : items.value));
const extraCount = computed(() => (props.preview ? Math.max(0, items.value.length - PREVIEW_MAX) : 0));
const showFull = ref(false); // modal pełnej galerii (z podglądu)

// lightbox
const lbVisible = ref(false);
const lbIndex = ref(0);
const lbImgs = computed(() => items.value.map((m) => m.url || ''));
const lbDownload = computed(() => items.value[lbIndex.value]?.downloadUrl ?? null);
// panel opisu w lightboksie: tytuł, data, opis, oznaczone osoby, transkrypcja
const lbItem = computed(() => items.value[lbIndex.value] ?? null);
const lbInfoOpen = ref(true);
const lbTranscriptOpen = ref(false);
type LbPerson = { key: string; name: string; tags: MediaTagDto[] };
const lbPeople = computed<LbPerson[]>(() => {
  const byKey = new Map<string, LbPerson>();
  for (const t of lbItem.value?.tags ?? []) {
    if (!t.name) continue;
    const key = t.individualId ?? t.name;
    const p = byKey.get(key) ?? { key, name: t.name, tags: [] };
    p.tags.push(t);
    byKey.set(key, p);
  }
  return [...byKey.values()];
});
const lbHasInfo = computed(() => {
  const m = lbItem.value;
  return !!m && !!(m.title || m.caption || m.transcription || m.takenDate || lbPeople.value.length);
});

// podświetlenie ramek oznaczenia na obrazku lightboxa po najechaniu na osobę w panelu; pozycja liczona z prostokąta obrazka co klatkę, bo lightbox animuje zoom i przesuwanie
const lbHover = ref<LbPerson | null>(null);
const lbBoxes = ref<Array<{ left: number; top: number; width: number; height: number }>>([]);
let lbRaf = 0;
function trackBoxes() {
  const img = document.querySelector<HTMLImageElement>('.vel-modal .vel-img');
  const p = lbHover.value;
  if (!img || !p) {
    lbBoxes.value = [];
    return;
  }
  const r = img.getBoundingClientRect();
  lbBoxes.value = p.tags.map((t) => ({ left: r.left + t.x * r.width, top: r.top + t.y * r.height, width: t.w * r.width, height: t.h * r.height }));
  lbRaf = requestAnimationFrame(trackBoxes);
}
function hoverPerson(p: LbPerson | null) {
  cancelAnimationFrame(lbRaf);
  lbHover.value = p;
  if (p) trackBoxes();
  else lbBoxes.value = [];
}
watch([lbVisible, lbIndex], () => hoverPerson(null));
onBeforeUnmount(() => cancelAnimationFrame(lbRaf));

// modale
const editing = ref<MediaDto | null>(null);
const editTitle = ref('');
const editCaption = ref('');
const editTranscription = ref('');
const editDate = ref<GedcomDateValue | null>(null);
const tagging = ref<MediaDto | null>(null);
const avatarFrom = ref<MediaDto | null>(null);

async function load() {
  loading.value = true;
  try {
    items.value = await api.gallery(props.person.id);
  } finally {
    loading.value = false;
  }
}
onMounted(load);

async function onUpload(e: Event) {
  const files = Array.from((e.target as HTMLInputElement).files ?? []);
  if (!files.length) return;
  uploading.value = true;
  try {
    const created = await api.uploadMedia(props.person.id, files);
    items.value = [...items.value, ...created];
    success(t('gallery.successUpload', created.length, { n: created.length }));
  } catch {
    error(t('gallery.errorUpload'));
  } finally {
    uploading.value = false;
    (e.target as HTMLInputElement).value = '';
  }
}

// drag-sort (natywny HTML5 DnD, bez zależności)
const dragIdx = ref<number | null>(null);
function onDragStart(i: number) {
  dragIdx.value = i;
}
function onDragOver(i: number) {
  if (dragIdx.value === null || dragIdx.value === i) return;
  const arr = [...items.value];
  const [moved] = arr.splice(dragIdx.value, 1);
  arr.splice(i, 0, moved);
  items.value = arr;
  dragIdx.value = i;
}
async function onDragEnd() {
  if (dragIdx.value === null) return;
  dragIdx.value = null;
  try {
    await api.reorderMedia(props.person.id, items.value.map((m) => m.id));
  } catch {
    error(t('gallery.errorReorder'));
  }
}

function openLightbox(i: number) {
  lbIndex.value = i;
  lbVisible.value = true;
}
// zastępczy avatar w nagłówku profilu otwiera ten lightbox
defineExpose({ openLightbox });

function openEdit(m: MediaDto) {
  editing.value = m;
  editTitle.value = m.title ?? '';
  editCaption.value = m.caption ?? '';
  editTranscription.value = m.transcription ?? '';
  editDate.value = m.takenDate;
}
async function saveEdit() {
  if (!editing.value) return;
  try {
    const updated = await api.patchMedia(editing.value.id, {
      title: editTitle.value.trim() || null,
      caption: editCaption.value.trim() || null,
      transcription: editTranscription.value.trim() || null,
      takenDate: editDate.value,
    });
    items.value = items.value.map((m) => (m.id === updated.id ? updated : m));
    success(t('gallery.successCaption'));
    editing.value = null;
  } catch {
    error(t('gallery.errorCaption'));
  }
}

function onTagged(updated: MediaDto) {
  items.value = items.value.map((m) => (m.id === updated.id ? updated : m));
  tagging.value = null;
}

function onAvatarSaved(person: IndividualDto) {
  avatarFrom.value = null;
  emit('avatar-changed', person);
  success(t('gallery.successAvatar'));
}

async function removePhoto(m: MediaDto) {
  const ok = await ask({ title: t('gallery.confirmTitle'), message: t('gallery.confirmMessage'), confirmLabel: t('gallery.confirmDelete'), danger: true });
  if (!ok) return;
  try {
    await api.deleteMedia(m.id);
    items.value = items.value.filter((x) => x.id !== m.id);
    success(t('gallery.successDelete'));
  } catch {
    error(t('gallery.errorDelete'));
  }
}
</script>

<template>
  <!-- w trybie podglądu nie zajmujemy miejsca, gdy brak zdjęć -->
  <div v-if="!preview || items.length" class="space-y-3">
    <!-- nagłówek: w pełnej galerii (readonly) niepotrzebny, tytuł daje modal -->
    <div v-if="!readonly" class="flex items-center justify-between">
      <span class="text-xs font-semibold uppercase tracking-wide text-slate-400">
        {{ $t('gallery.title') }}<span v-if="preview && items.length" class="ml-1 text-slate-300">({{ items.length }})</span>
      </span>
      <!-- edycja: upload -->
      <label v-if="!isReadonly" class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-700">
        <input type="file" accept="image/*" multiple class="hidden" @change="onUpload" />
        {{ uploading ? $t('gallery.uploading') : $t('gallery.upload') }}
      </label>
      <!-- podgląd: otwórz pełną galerię -->
      <button
        v-else-if="preview && items.length"
        class="text-xs font-medium text-sky-600 hover:underline"
        @click="showFull = true"
      >
        {{ $t('gallery.openFull') }}
      </button>
    </div>

    <p v-if="loading && !isReadonly" class="text-sm text-slate-400">{{ $t('gallery.loading') }}</p>
    <p v-else-if="!items.length && !isReadonly" class="text-sm text-slate-400">{{ $t('gallery.empty') }}</p>

    <div v-if="visibleItems.length" class="grid grid-cols-3 gap-2">
      <div
        v-for="(m, index) in visibleItems"
        :key="m.id"
        class="group relative aspect-square overflow-hidden rounded-lg border border-slate-200 bg-slate-100"
        :class="[{ 'opacity-40': dragIdx === index }, isReadonly || isForeign(m) ? '' : 'cursor-move']"
        :draggable="!isReadonly && !isForeign(m)"
        @dragstart="!isReadonly && !isForeign(m) && onDragStart(index)"
        @dragover.prevent="!isReadonly && !isForeign(m) && onDragOver(index)"
        @dragend="!isReadonly && onDragEnd()"
        @drop.prevent="!isReadonly && onDragEnd()"
      >
        <img
          :src="m.url || ''"
          :alt="m.caption || ''"
          class="h-full w-full cursor-zoom-in object-cover"
          draggable="false"
          @click="openLightbox(index)"
        />
        <!-- nakładka „+N więcej" na ostatnim kafelku podglądu -->
        <button
          v-if="preview && extraCount && index === visibleItems.length - 1"
          class="absolute inset-0 flex items-center justify-center bg-black/55 text-lg font-semibold text-white"
          @click.stop="showFull = true"
        >
          +{{ extraCount }}
        </button>
        <!-- liczba oznaczeń; przy cudzym zdjęciu dopisek, że osoba jest na nim oznaczona -->
        <span v-if="m.tags.length" class="absolute left-1 top-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white">
          ◰ {{ m.tags.length }}<template v-if="isForeign(m)"> · {{ $t('gallery.taggedHere') }}</template>
        </span>
        <!-- data -->
        <span v-if="m.takenDate" class="absolute bottom-1 left-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white">
          {{ formatDate(m.takenDate) }}
        </span>
        <!-- pobranie oryginału (każdy tryb) -->
        <a
          v-if="m.downloadUrl"
          :href="m.downloadUrl"
          class="absolute bottom-1 right-1 rounded bg-black/60 px-1.5 py-0.5 text-[11px] text-white opacity-0 transition hover:bg-black/80 group-hover:opacity-100"
          :title="$t('gallery.download')"
          :aria-label="$t('gallery.download')"
          @click.stop
        >⤓</a>
        <!-- akcje (tylko edycja) -->
        <div v-if="!isReadonly" class="absolute inset-x-0 top-0 flex justify-end gap-1 bg-gradient-to-b from-black/50 to-transparent p-1 opacity-0 transition group-hover:opacity-100">
          <button class="rounded bg-white/90 px-1.5 py-0.5 text-[11px] hover:bg-white" :title="$t('gallery.btnCaption')" @click="openEdit(m)">✎</button>
          <button class="rounded bg-white/90 px-1.5 py-0.5 text-[11px] hover:bg-white" :title="$t('gallery.btnTags')" @click="tagging = m">◰</button>
          <button class="rounded bg-white/90 px-1.5 py-0.5 text-[11px] hover:bg-white" :title="$t('gallery.btnSetAvatar')" @click="avatarFrom = m">☺</button>
          <button v-if="!isForeign(m)" class="rounded bg-rose-500/90 px-1.5 py-0.5 text-[11px] text-white hover:bg-rose-600" :title="$t('common.delete')" @click="removePhoto(m)">✕</button>
        </div>
      </div>
    </div>

    <ClientOnly>
      <VueEasyLightbox :visible="lbVisible" :imgs="lbImgs" :index="lbIndex" @hide="lbVisible = false" @on-index-change="(_old: number, i: number) => (lbIndex = i)" />
      <!-- pasek lightboxa da się tylko podmienić w całości, więc przycisk pobierania leży nad nim -->
      <Teleport to="body">
        <a
          v-if="lbVisible && lbDownload"
          :href="lbDownload"
          class="fixed left-4 top-4 z-[10000] rounded-lg bg-black/60 px-3 py-1.5 text-sm font-medium text-white hover:bg-black/80"
        >⤓ {{ $t('gallery.download') }}</a>
        <!-- ramki oznaczenia osoby wskazanej w panelu opisu -->
        <template v-if="lbVisible">
          <div
            v-for="(b, i) in lbBoxes"
            :key="i"
            class="pointer-events-none fixed z-[10000] rounded-md border-[3px] border-amber-400 bg-amber-300/20 shadow-[0_0_18px_4px_rgba(251,191,36,0.75)]"
            :style="{ left: `${b.left - 4}px`, top: `${b.top - 4}px`, width: `${b.width + 8}px`, height: `${b.height + 8}px` }"
          />
        </template>
        <!-- opis zdjęcia (np. który to akt, kto, z którego roku) i transkrypcja; odsunięty od przycisku zamknięcia i strzałki „dalej" -->
        <template v-if="lbVisible && lbItem && lbHasInfo">
          <aside
            v-if="lbInfoOpen"
            class="fixed right-16 top-16 z-[10000] flex max-h-[calc(100vh-9rem)] w-[26rem] max-w-[calc(100vw-5rem)] flex-col overflow-hidden rounded-xl bg-white/95 text-slate-800 shadow-2xl"
            @wheel.stop
          >
            <div class="flex items-start gap-2 border-b border-slate-200 px-4 py-3">
              <div class="min-w-0 flex-1">
                <p class="text-sm font-semibold leading-snug">{{ lbItem.title || lbItem.filename }}</p>
                <p v-if="lbItem.takenDate" class="mt-0.5 text-xs text-slate-500">{{ formatDate(lbItem.takenDate) }}</p>
              </div>
              <button class="rounded px-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" :title="$t('gallery.lbHideInfo')" :aria-label="$t('gallery.lbHideInfo')" @click="lbInfoOpen = false">✕</button>
            </div>
            <div class="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm">
              <p v-if="lbItem.caption" class="whitespace-pre-line leading-relaxed text-slate-700">{{ lbItem.caption }}</p>
              <div v-if="lbPeople.length">
                <p class="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{{ $t('gallery.lbPeople') }}</p>
                <!-- najechanie (mysz) lub dotknięcie podświetla, w którym miejscu zdjęcia/aktu jest ta osoba -->
                <div class="flex flex-wrap gap-1">
                  <button
                    v-for="p in lbPeople"
                    :key="p.key"
                    type="button"
                    class="rounded-full px-2 py-0.5 text-xs text-slate-700 transition"
                    :class="lbHover?.key === p.key ? 'bg-amber-300' : 'bg-slate-100 hover:bg-amber-200'"
                    @pointerenter="(e: PointerEvent) => e.pointerType === 'mouse' && hoverPerson(p)"
                    @pointerleave="(e: PointerEvent) => e.pointerType === 'mouse' && hoverPerson(null)"
                    @click="hoverPerson(lbHover?.key === p.key ? null : p)"
                  >{{ p.name }}</button>
                </div>
              </div>
              <div v-if="lbItem.transcription">
                <button class="flex w-full items-center justify-between text-xs font-semibold uppercase tracking-wide text-sky-700 hover:text-sky-900" @click="lbTranscriptOpen = !lbTranscriptOpen">
                  <span>{{ $t('gallery.transcription') }}</span><span>{{ lbTranscriptOpen ? '▾' : '▸' }}</span>
                </button>
                <p v-if="lbTranscriptOpen" class="mt-2 whitespace-pre-line rounded-lg bg-amber-50 p-3 font-serif text-[13px] leading-relaxed text-slate-800">{{ lbItem.transcription }}</p>
              </div>
            </div>
          </aside>
          <button
            v-else
            class="fixed right-16 top-16 z-[10000] rounded-lg bg-black/60 px-3 py-1.5 text-sm font-medium text-white hover:bg-black/80"
            @click="lbInfoOpen = true"
          >ⓘ {{ $t('gallery.lbShowInfo') }}</button>
        </template>
      </Teleport>
    </ClientOnly>

    <!-- pełna galeria w osobnym oknie (z podglądu) -->
    <CommonModal v-if="preview" :open="showFull" :title="$t('gallery.title')" max-width="max-w-3xl" @close="showFull = false">
      <div class="p-5">
        <PersonGallery :person="person" readonly />
      </div>
    </CommonModal>

    <!-- edycja tytułu, opisu, daty i transkrypcji -->
    <CommonModal :open="!!editing" :title="$t('gallery.editTitle')" max-width="max-w-lg" :close-on-backdrop="false" @close="editing = null">
      <div class="space-y-3 p-5">
        <label class="block">
          <span class="mb-1 block text-xs font-medium text-slate-500">{{ $t('gallery.titleLabel') }}</span>
          <input v-model="editTitle" type="text" class="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
        </label>
        <label class="block">
          <span class="mb-1 block text-xs font-medium text-slate-500">{{ $t('gallery.captionLabel') }}</span>
          <textarea v-model="editCaption" rows="2" class="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
        </label>
        <div>
          <span class="mb-1 block text-xs font-medium text-slate-500">{{ $t('gallery.dateLabel') }}</span>
          <PersonGedcomDateInput v-model="editDate" />
        </div>
        <label class="block">
          <span class="mb-1 block text-xs font-medium text-slate-500">{{ $t('gallery.transcriptionLabel') }}</span>
          <textarea v-model="editTranscription" rows="8" class="w-full rounded-lg border border-slate-200 px-3 py-2 font-serif text-sm" />
        </label>
      </div>
      <template #footer>
        <div class="flex justify-end gap-2">
          <button class="rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100" @click="editing = null">{{ $t('common.cancel') }}</button>
          <button class="rounded-lg bg-sky-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-sky-700" @click="saveEdit">{{ $t('common.save') }}</button>
        </div>
      </template>
    </CommonModal>

    <!-- oznaczanie osób -->
    <CommonModal :open="!!tagging" :title="$t('gallery.tagModalTitle')" max-width="max-w-2xl" :close-on-backdrop="false" @close="tagging = null">
      <div class="p-5">
        <PersonPhotoTagger v-if="tagging" :media="tagging" :tree-id="person.treeId" @saved="onTagged" @close="tagging = null" />
      </div>
    </CommonModal>

    <!-- avatar ze zdjęcia galerii -->
    <CommonModal :open="!!avatarFrom" :title="$t('gallery.avatarModalTitle')" max-width="max-w-lg" :close-on-backdrop="false" @close="avatarFrom = null">
      <div class="p-5">
        <PersonAvatarEditor v-if="avatarFrom" :person="person" :src="avatarFrom.url" @saved="onAvatarSaved" @cancel="avatarFrom = null" />
      </div>
    </CommonModal>
  </div>
</template>
