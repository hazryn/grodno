<script setup lang="ts">
/** Modal „Nowe konto”: admin zakłada konto (bez hasła), osoba dostaje mail z linkiem do ustawienia hasła. Tag: <AdminNewAccountModal>. */
import { formatPersonName, normalizeLocale, type UserRole } from '@rodno/shared';
import {
  ACCOUNT_ROLES,
  fetchErrorStatus,
  useAccountsApi,
  type AdminAccount,
} from '~/composables/useAccountsApi';

const props = defineProps<{
  open: boolean;
  treeId: string | null;
  /** Istniejące konta: ostrzeżenie, gdy wybrana osoba ma już konto. */
  accounts: AdminAccount[];
}>();
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'created', account: AdminAccount): void;
}>();

const { t, locale } = useI18n();
const api = useApi();
const accountsApi = useAccountsApi();
const { success, error } = useToast();

const MAIL_LOCALES = ['pl', 'en', 'de'] as const;
type MailLocale = (typeof MAIL_LOCALES)[number];

function blank() {
  return {
    email: '',
    firstName: '',
    lastName: '',
    role: 'member' as UserRole,
    locale: normalizeLocale(locale.value) as MailLocale,
    person: null as { id: string; name: string } | null,
  };
}

const form = reactive(blank());
const submitting = ref(false);
const emailTaken = ref(false);

// Świeży formularz przy każdym otwarciu.
watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return;
    Object.assign(form, blank());
    emailTaken.value = false;
  },
);
watch(
  () => form.email,
  () => (emailTaken.value = false),
);

const linkedAccount = computed(() =>
  form.person ? props.accounts.find((a) => a.individualId === form.person!.id) ?? null : null,
);

async function pickPerson(id: string) {
  try {
    const indi = await api.individual(id);
    form.person = { id, name: formatPersonName(indi.names, normalizeLocale(locale.value)) || indi.primaryName };
    // Imię i nazwisko konta podpowiadamy z osoby, jeśli admin jeszcze ich nie wpisał.
    const name = indi.names[0];
    if (!form.firstName.trim() && name?.given) form.firstName = name.given;
    if (!form.lastName.trim() && name?.surname) form.lastName = name.surname;
  } catch {
    error(t('admin.accounts.errorPerson'));
  }
}

async function submit() {
  if (submitting.value) return;
  submitting.value = true;
  try {
    const created = await accountsApi.create({
      email: form.email.trim(),
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
      role: form.role,
      locale: form.locale,
      individualId: form.person?.id ?? null,
    });
    success(t('admin.accounts.successCreate', { email: created.email }));
    emit('created', created);
  } catch (err) {
    if (fetchErrorStatus(err) === 409) {
      emailTaken.value = true;
      error(t('admin.accounts.errorDuplicate'));
    } else {
      error(t('admin.accounts.errorCreate'));
    }
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <CommonModal :open="open" :title="$t('admin.accounts.newTitle')" :close-on-backdrop="false" @close="emit('close')">
    <form id="new-account-form" class="space-y-4 px-5 py-4" @submit.prevent="submit">
      <p class="text-xs text-slate-500">{{ $t('admin.accounts.newIntro') }}</p>

      <label class="block">
        <span class="mb-1 block text-xs font-medium text-slate-600">{{ $t('admin.accounts.email') }}</span>
        <input
          v-model="form.email"
          type="email"
          required
          maxlength="254"
          autocomplete="off"
          class="w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-2"
          :class="emailTaken ? 'border-rose-300 focus:border-rose-400 focus:ring-rose-100' : 'border-slate-200 focus:border-amber-400 focus:ring-amber-100'"
        />
        <span v-if="emailTaken" class="mt-1 block text-xs text-rose-600">{{ $t('admin.accounts.errorDuplicate') }}</span>
      </label>

      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label class="block">
          <span class="mb-1 block text-xs font-medium text-slate-600">{{ $t('admin.accounts.firstName') }}</span>
          <input
            v-model="form.firstName"
            type="text"
            required
            maxlength="100"
            class="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-100"
          />
        </label>
        <label class="block">
          <span class="mb-1 block text-xs font-medium text-slate-600">{{ $t('admin.accounts.lastName') }}</span>
          <input
            v-model="form.lastName"
            type="text"
            maxlength="100"
            class="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-100"
          />
        </label>
      </div>

      <fieldset>
        <legend class="mb-1 text-xs font-medium text-slate-600">{{ $t('admin.accounts.role') }}</legend>
        <div class="space-y-1.5">
          <label
            v-for="r in ACCOUNT_ROLES"
            :key="r.value"
            class="flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 transition"
            :class="form.role === r.value ? 'border-amber-300 bg-amber-50' : 'border-slate-200 hover:bg-slate-50'"
          >
            <input v-model="form.role" type="radio" name="role" :value="r.value" class="mt-0.5 accent-amber-500" />
            <span class="min-w-0">
              <span class="block text-sm font-medium text-slate-700">{{ $t(r.label) }}</span>
              <span class="block text-xs text-slate-500">{{ $t(r.hint) }}</span>
            </span>
          </label>
        </div>
      </fieldset>

      <label class="block">
        <span class="mb-1 block text-xs font-medium text-slate-600">{{ $t('admin.accounts.mailLocale') }}</span>
        <select v-model="form.locale" class="w-full rounded-lg border border-slate-200 px-2 py-2 text-sm">
          <option v-for="l in MAIL_LOCALES" :key="l" :value="l">{{ $t(`admin.accounts.locale_${l}`) }}</option>
        </select>
      </label>

      <div>
        <span class="mb-1 block text-xs font-medium text-slate-600">{{ $t('admin.accounts.person') }}</span>
        <div
          v-if="form.person"
          class="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
        >
          <span class="truncate text-sm font-medium text-slate-700">{{ form.person.name }}</span>
          <button
            type="button"
            class="shrink-0 rounded-md px-2 py-0.5 text-xs font-medium text-slate-500 transition hover:bg-slate-200"
            @click="form.person = null"
          >
            {{ $t('admin.accounts.personClear') }}
          </button>
        </div>
        <template v-else>
          <SearchBox v-if="treeId" :tree-id="treeId" @select="pickPerson" />
          <p v-else class="text-xs text-rose-500">{{ $t('admin.noTree') }}</p>
          <p class="mt-1 text-xs text-slate-400">{{ $t('admin.accounts.personHint') }}</p>
        </template>
        <p v-if="linkedAccount" class="mt-1 text-xs text-amber-700">
          {{ $t('admin.accounts.personTaken', { email: linkedAccount.email }) }}
        </p>
      </div>
      <!-- miejsce na rozwiniętą listę wyników wyszukiwania osoby -->
      <div v-if="!form.person" class="h-24" />
    </form>

    <template #footer>
      <div class="flex justify-end gap-2">
        <button
          type="button"
          class="rounded-lg px-3 py-2 text-sm font-medium text-slate-500 transition hover:bg-slate-100"
          @click="emit('close')"
        >
          {{ $t('admin.cancel') }}
        </button>
        <button
          type="submit"
          form="new-account-form"
          :disabled="submitting"
          class="rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-amber-600 disabled:opacity-50"
        >
          {{ submitting ? $t('admin.accounts.sending') : $t('admin.accounts.createAndInvite') }}
        </button>
      </div>
    </template>
  </CommonModal>
</template>
