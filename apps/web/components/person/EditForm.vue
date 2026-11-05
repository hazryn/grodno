<script setup lang="ts">
import { type IndividualDto, type PersonName, type Sex } from '@rodno/shared';

/** Edycja danych osoby. `section` wybiera zakres pól (taby w panelu). Tag: <PersonEditForm>. */
const props = withDefaults(
  defineProps<{ person: IndividualDto; section?: 'basic' | 'contact' }>(),
  { section: 'basic' },
);
const emit = defineEmits<{ (e: 'saved', person: IndividualDto): void }>();

const api = useApi();
const { success, error } = useToast();
const { t } = useI18n();
const { voto } = useDomainLabels();

const primary = props.person.names[0] ?? { type: 'birth', given: '', surname: '', full: '' };
const given = ref(primary.given ?? '');
const surname = ref(primary.surname ?? '');
// Nazwiska po ślubie (primo/secundo voto): „generalnie 2".
const marriedSurnames = ref<string[]>(
  props.person.names.filter((n) => n.type === 'married' && (n.surname ?? '').trim()).map((n) => n.surname as string),
);
const sex = ref<Sex>(props.person.sex);
const bio = ref(props.person.bio ?? '');
const hypothesis = ref(props.person.hypothesis ?? '');
const facebookUrl = ref(props.person.facebookUrl ?? '');
const linkedinUrl = ref(props.person.linkedinUrl ?? '');
const xUrl = ref(props.person.xUrl ?? '');
const instagramUrl = ref(props.person.instagramUrl ?? '');
const emails = ref<string[]>([...props.person.emails]);
const saving = ref(false);

const SEXES: Array<{ value: Sex; label: string }> = [
  { value: 'M', label: t('editForm.sexMale') },
  { value: 'F', label: t('editForm.sexFemale') },
  { value: 'U', label: t('editForm.sexUnknown') },
];

function addEmail() {
  emails.value = [...emails.value, ''];
}
function removeEmail(i: number) {
  emails.value = emails.value.filter((_, idx) => idx !== i);
}
// drag-sort e-maili (natywny HTML5 DnD)
const emailDrag = ref<number | null>(null);
function eDragStart(i: number) {
  emailDrag.value = i;
}
function eDragOver(i: number) {
  if (emailDrag.value === null || emailDrag.value === i) return;
  const a = [...emails.value];
  const [m] = a.splice(emailDrag.value, 1);
  a.splice(i, 0, m);
  emails.value = a;
  emailDrag.value = i;
}
function eDragEnd() {
  emailDrag.value = null;
}
function addMarried() {
  if (marriedSurnames.value.length < 4) marriedSurnames.value = [...marriedSurnames.value, ''];
}
function removeMarried(i: number) {
  marriedSurnames.value = marriedSurnames.value.filter((_, idx) => idx !== i);
}

async function save() {
  saving.value = true;
  try {
    let patch;
    if (props.section === 'basic') {
      const g = given.value.trim();
      const full = `${g} ${surname.value}`.trim();
      const names: PersonName[] = [
        { type: primary.type || 'birth', given: g || null, surname: surname.value.trim() || null, full: full || '…' },
      ];
      // zachowaj inne warianty (np. aka), poza „po ślubie" (przebudowywane niżej)
      for (const n of props.person.names.slice(1)) {
        if (n.type !== 'married' && n.type !== 'maiden') names.push(n);
      }
      for (const ms of marriedSurnames.value) {
        const s = ms.trim();
        if (s) names.push({ type: 'married', given: g || null, surname: s, full: `${g} ${s}`.trim() });
      }
      patch = { names, sex: sex.value, bio: bio.value.trim() || null, hypothesis: hypothesis.value.trim() || null };
    } else {
      patch = {
        facebookUrl: facebookUrl.value.trim() || null,
        linkedinUrl: linkedinUrl.value.trim() || null,
        xUrl: xUrl.value.trim() || null,
        instagramUrl: instagramUrl.value.trim() || null,
        emails: emails.value.map((e) => e.trim()).filter(Boolean),
      };
    }
    const updated = await api.updateIndividual(props.person.id, patch);
    success(t('editForm.success'));
    emit('saved', updated);
  } catch {
    error(t('editForm.error'));
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <form class="space-y-4" @submit.prevent="save">
    <template v-if="section === 'basic'">
      <div class="grid grid-cols-2 gap-3">
        <label class="block">
          <span class="mb-1 block text-xs font-medium text-slate-500">{{ $t('editForm.firstName') }}</span>
          <input v-model="given" type="text" class="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm" />
        </label>
        <label class="block">
          <span class="mb-1 block text-xs font-medium text-slate-500">{{ $t('editForm.lastName') }}</span>
          <input v-model="surname" type="text" class="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm" />
        </label>
      </div>

      <div>
        <span class="mb-1 block text-xs font-medium text-slate-500">{{ $t('editForm.marriedSurnames') }}</span>
        <div class="space-y-2">
          <div v-for="(_, i) in marriedSurnames" :key="i" class="flex items-center gap-2">
            <span v-if="marriedSurnames.length > 1" class="w-28 shrink-0 text-right text-xs text-slate-400">{{ voto(i) }}</span>
            <input v-model="marriedSurnames[i]" type="text" :placeholder="$t('editForm.surnamePlaceholder')" class="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-sm" />
            <button type="button" class="rounded-lg px-2 text-slate-400 hover:bg-slate-100" @click="removeMarried(i)">✕</button>
          </div>
          <button v-if="marriedSurnames.length < 4" type="button" class="text-xs font-medium text-sky-600 hover:underline" @click="addMarried">
            {{ $t('editForm.addMarriedSurname') }}
          </button>
        </div>
      </div>

      <div>
        <span class="mb-1 block text-xs font-medium text-slate-500">{{ $t('editForm.sex') }}</span>
        <div class="flex gap-2">
          <button
            v-for="s in SEXES"
            :key="s.value"
            type="button"
            class="rounded-lg border px-3 py-1.5 text-sm transition"
            :class="sex === s.value ? 'border-sky-500 bg-sky-50 text-sky-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'"
            @click="sex = s.value"
          >
            {{ s.label }}
          </button>
        </div>
      </div>

      <label class="block">
        <span class="mb-1 block text-xs font-medium text-slate-500">{{ $t('editForm.bio') }}</span>
        <textarea v-model="bio" rows="5" class="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
        <span class="mt-1 block text-xs text-slate-400">{{ $t('editForm.bioHint') }}</span>
      </label>

      <!-- osoba-hipoteza: niepuste pole = przerywana ramka i „?” na kafelku drzewa -->
      <label class="block">
        <span class="mb-1 flex items-center gap-1.5 text-xs font-medium text-amber-700">
          <span class="flex h-4 w-4 items-center justify-center rounded-full bg-amber-500 text-[10px] font-bold text-white">?</span>
          {{ $t('editForm.hypothesis') }}
        </span>
        <textarea
          v-model="hypothesis"
          rows="3"
          :placeholder="$t('editForm.hypothesisPlaceholder')"
          class="w-full rounded-lg border px-3 py-2 text-sm"
          :class="hypothesis.trim() ? 'border-dashed border-amber-400 bg-amber-50/40' : 'border-slate-200'"
        />
        <span class="mt-1 block text-xs text-slate-400">{{ $t('editForm.hypothesisHint') }}</span>
      </label>
    </template>

    <template v-else>
      <div class="space-y-2">
        <span class="block text-xs font-medium text-slate-500">{{ $t('editForm.socialProfiles') }}</span>
        <input v-model="facebookUrl" type="url" :placeholder="$t('editForm.facebookUrl')" class="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm" />
        <input v-model="linkedinUrl" type="url" :placeholder="$t('editForm.linkedinUrl')" class="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm" />
        <input v-model="instagramUrl" type="url" :placeholder="$t('editForm.instagramUrl')" class="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm" />
        <input v-model="xUrl" type="url" :placeholder="$t('editForm.xUrl')" class="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm" />
      </div>

      <div class="space-y-2">
        <span class="block text-xs font-medium text-slate-500">{{ $t('editForm.emails') }}</span>
        <div
          v-for="(_, i) in emails"
          :key="i"
          class="flex items-center gap-2"
          :class="{ 'opacity-40': emailDrag === i }"
          @dragover.prevent="eDragOver(i)"
          @drop.prevent="eDragEnd"
        >
          <span
            class="cursor-move select-none text-slate-300 hover:text-slate-500"
            :title="$t('editForm.dragToReorder')"
            draggable="true"
            @dragstart="eDragStart(i)"
            @dragend="eDragEnd"
          >⠿</span>
          <input v-model="emails[i]" type="email" :placeholder="$t('editForm.emailPlaceholder')" class="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-sm" />
          <button type="button" class="rounded-lg px-2 text-slate-400 hover:bg-slate-100" @click="removeEmail(i)">✕</button>
        </div>
        <button type="button" class="text-xs font-medium text-sky-600 hover:underline" @click="addEmail">{{ $t('editForm.addEmail') }}</button>
      </div>
    </template>

    <div class="flex justify-end">
      <button
        type="submit"
        :disabled="saving"
        class="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-50"
      >
        {{ saving ? $t('editForm.saving') : $t('editForm.save') }}
      </button>
    </div>
  </form>
</template>
