<script setup lang="ts">
import type { GedcomDateValue, IndividualDto, PersonCard, RelativeKind, Sex } from '@rodno/shared';
import { femaleSurname } from '@rodno/shared';

/** Dodanie krewnego: nowa osoba (formularz) albo osoba już będąca w drzewie. Tag: <PersonAddRelativeDialog>. */
const props = defineProps<{
  target: { id: string; name: string; kind: RelativeKind } | null;
  treeId: string;
}>();
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'done', personId: string): void;
}>();

const { t } = useI18n();
const api = useApi();
const { error } = useToast();

const mode = ref<'new' | 'existing'>('new');
const anchor = ref<IndividualDto | null>(null);
const saving = ref(false);

const given = ref('');
const surname = ref('');
const sex = ref<Sex>('U');
const birthDate = ref<GedcomDateValue | null>(null);
const birthPlace = ref('');
const deceased = ref(false);
const deathDate = ref<GedcomDateValue | null>(null);
const deathPlace = ref('');
const existing = ref<PersonCard | null>(null);
const otherParentId = ref<string>('');

const kind = computed(() => props.target?.kind ?? 'son');
const isChild = computed(() => kind.value === 'son' || kind.value === 'daughter');

/** Partnerzy osoby, z którymi może mieć dziecko (wybór drugiego rodzica). */
const coParents = computed(() =>
  (anchor.value?.marriages ?? []).filter((m) => m.spouseId).map((m) => ({ id: m.spouseId as string, name: m.spouseName ?? '…' })),
);

/** Nazwisko w formie męskiej (Kowalska → Kowalski), do podpowiedzi nazwiska ojca, brata, syna. */
function maleSurname(s: string): string {
  if (s.endsWith('dzka')) return `${s.slice(0, -4)}dzki`;
  if (s.endsWith('cka')) return `${s.slice(0, -3)}cki`;
  if (s.endsWith('ska')) return `${s.slice(0, -3)}ski`;
  return s;
}

function birthSurname(p: IndividualDto | null): string {
  const n = p?.names.find((x) => x.type === 'birth') ?? p?.names[0];
  return n?.surname?.trim() ?? '';
}

/** Podpowiedź nazwiska: rodowe osoby (ojciec, rodzeństwo) albo nazwisko ojca dziecka. */
async function suggestSurname(): Promise<string> {
  const k = kind.value;
  if (k === 'mother' || k === 'partner') return '';
  let base = birthSurname(anchor.value);
  if (isChild.value && anchor.value?.sex === 'F' && otherParentId.value) {
    try {
      const father = await api.individual(otherParentId.value);
      if (father.sex === 'M') base = birthSurname(father);
    } catch {
      /* zostaje nazwisko matki */
    }
  }
  if (!base) return '';
  const male = maleSurname(base);
  return k === 'sister' || k === 'daughter' ? femaleSurname(male) ?? base : male;
}

function defaultSex(k: RelativeKind, anchorSex?: Sex): Sex {
  if (k === 'father' || k === 'brother' || k === 'son') return 'M';
  if (k === 'mother' || k === 'sister' || k === 'daughter') return 'F';
  return anchorSex === 'M' ? 'F' : anchorSex === 'F' ? 'M' : 'U';
}

watch(
  () => props.target,
  async (tg) => {
    if (!tg) return;
    mode.value = 'new';
    given.value = '';
    surname.value = '';
    birthDate.value = null;
    birthPlace.value = '';
    deceased.value = false;
    deathDate.value = null;
    deathPlace.value = '';
    existing.value = null;
    otherParentId.value = '';
    anchor.value = null;
    try {
      anchor.value = await api.individual(tg.id);
    } catch {
      /* formularz działa i bez danych osoby */
    }
    sex.value = defaultSex(tg.kind, anchor.value?.sex);
    if (isChild.value && coParents.value.length === 1) otherParentId.value = coParents.value[0].id;
    surname.value = await suggestSurname();
  },
  { immediate: true },
);

watch(otherParentId, async () => {
  if (isChild.value && mode.value === 'new') surname.value = await suggestSurname();
});

const title = computed(() => (props.target ? t(`addRelative.${props.target.kind}`) : ''));
const canSave = computed(() =>
  mode.value === 'new' ? !!(given.value.trim() || surname.value.trim()) : !!existing.value,
);

function apiMessage(e: unknown): string | null {
  const data = (e as { data?: { message?: unknown } }).data;
  return typeof data?.message === 'string' ? data.message : null;
}

async function save() {
  if (!props.target || !canSave.value) return;
  saving.value = true;
  const co = isChild.value ? otherParentId.value || null : undefined;
  try {
    if (mode.value === 'new') {
      const res = await api.createPerson({
        treeId: props.treeId,
        given: given.value.trim() || null,
        surname: surname.value.trim() || null,
        sex: sex.value,
        birthDateRaw: birthDate.value?.raw ?? null,
        birthPlace: birthPlace.value.trim() || null,
        deceased: deceased.value,
        deathDateRaw: deceased.value ? deathDate.value?.raw ?? null : null,
        deathPlace: deceased.value ? deathPlace.value.trim() || null : null,
        relativeOf: props.target.id,
        kind: props.target.kind,
        otherParentId: co,
      });
      emit('done', res.id);
    } else if (existing.value) {
      await api.addRelative(props.target.id, { kind: props.target.kind, relativeId: existing.value.id, otherParentId: co });
      emit('done', existing.value.id);
    }
  } catch (e) {
    error(apiMessage(e) ?? t('addRelative.errorSave'));
  } finally {
    saving.value = false;
  }
}

const input = 'w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none transition focus:border-amber-400 focus:ring-2 focus:ring-amber-100';
const label = 'mb-1 block text-xs font-medium text-slate-500';
</script>

<template>
  <CommonModal :open="!!target" :title="title" max-width="max-w-md" @close="emit('close')">
    <div class="space-y-4 px-5 py-4">
      <p class="text-xs text-slate-500">{{ $t('addRelative.to', { name: target?.name }) }}</p>

      <div class="grid grid-cols-2 gap-1 rounded-lg border border-slate-200 p-0.5 text-xs font-medium">
        <button
          class="rounded-md px-3 py-1.5 transition"
          :class="mode === 'new' ? 'bg-amber-100 text-amber-800' : 'text-slate-500 hover:bg-slate-50'"
          @click="mode = 'new'"
        >
          {{ $t('addRelative.modeNew') }}
        </button>
        <button
          class="rounded-md px-3 py-1.5 transition"
          :class="mode === 'existing' ? 'bg-amber-100 text-amber-800' : 'text-slate-500 hover:bg-slate-50'"
          @click="mode = 'existing'"
        >
          {{ $t('addRelative.modeExisting') }}
        </button>
      </div>

      <template v-if="mode === 'new'">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label :class="label" for="ar-given">{{ $t('addRelative.given') }}</label>
            <input id="ar-given" v-model="given" :class="input" autocomplete="off" />
          </div>
          <div>
            <label :class="label" for="ar-surname">{{ $t('addRelative.surname') }}</label>
            <input id="ar-surname" v-model="surname" :class="input" autocomplete="off" />
          </div>
        </div>
        <div v-if="target?.kind === 'partner'">
          <label :class="label" for="ar-sex">{{ $t('addRelative.sex') }}</label>
          <select id="ar-sex" v-model="sex" :class="input">
            <option value="M">{{ $t('addRelative.sexM') }}</option>
            <option value="F">{{ $t('addRelative.sexF') }}</option>
            <option value="U">{{ $t('addRelative.sexU') }}</option>
          </select>
        </div>
        <div>
          <span :class="label">{{ $t('addRelative.birthDate') }}</span>
          <PersonGedcomDateInput v-model="birthDate" />
        </div>
        <div>
          <label :class="label" for="ar-bplace">{{ $t('addRelative.birthPlace') }}</label>
          <input id="ar-bplace" v-model="birthPlace" :class="input" autocomplete="off" />
        </div>
        <label class="flex items-center gap-2 text-sm text-slate-600">
          <input v-model="deceased" type="checkbox" class="h-4 w-4 rounded border-slate-300 text-amber-500 focus:ring-amber-300" />
          {{ $t('addRelative.deceased') }}
        </label>
        <template v-if="deceased">
          <div>
            <span :class="label">{{ $t('addRelative.deathDate') }}</span>
            <PersonGedcomDateInput v-model="deathDate" />
          </div>
          <div>
            <label :class="label" for="ar-dplace">{{ $t('addRelative.deathPlace') }}</label>
            <input id="ar-dplace" v-model="deathPlace" :class="input" autocomplete="off" />
          </div>
        </template>
      </template>

      <template v-else>
        <div v-if="existing" class="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm">
          <span class="truncate font-medium text-slate-800">{{ existing.displayName || existing.name }}</span>
          <button class="ml-2 text-xs text-slate-500 hover:text-slate-800" @click="existing = null">{{ $t('addRelative.change') }}</button>
        </div>
        <PersonPicker v-else :tree-id="treeId" :placeholder="$t('addRelative.searchExisting')" @select="(p) => (existing = p)" />
      </template>

      <div v-if="isChild && coParents.length">
        <label :class="label" for="ar-coparent">{{ $t('addRelative.otherParent') }}</label>
        <select id="ar-coparent" v-model="otherParentId" :class="input">
          <option value="">{{ $t('addRelative.otherParentUnknown') }}</option>
          <option v-for="c in coParents" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
      </div>
    </div>

    <template #footer>
      <div class="flex justify-end gap-2">
        <button class="rounded-lg px-3 py-2 text-sm font-medium text-slate-500 transition hover:bg-slate-100" @click="emit('close')">
          {{ $t('common.cancel') }}
        </button>
        <button
          class="rounded-lg bg-amber-500 px-4 py-2 text-sm font-medium text-white transition hover:bg-amber-600 disabled:opacity-50"
          :disabled="!canSave || saving"
          @click="save"
        >
          {{ saving ? $t('common.saving') : $t('addRelative.save') }}
        </button>
      </div>
    </template>
  </CommonModal>
</template>
