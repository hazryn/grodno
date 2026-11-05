<script setup lang="ts">
import type { CitationDto, IndividualDto } from '@rodno/shared';

/** Zakładka edycji „Źródła”: lista cytowań osoby z edycją i usuwaniem oraz dodawanie nowego. Tag: <PersonSourcesEditor>. */
const props = defineProps<{ person: IndividualDto }>();

const { t } = useI18n();
const api = useApi();
const { error, success } = useToast();
const { ask } = useConfirm();
const { eventLabel } = useDomainLabels();

const citations = ref<CitationDto[]>([]);
const editingId = ref<string | null>(null);
const adding = ref(false);

async function load() {
  try {
    citations.value = await api.citations(props.person.id);
  } catch {
    error(t('sources.errorLoad'));
  }
}
watch(() => props.person.id, load, { immediate: true });

function onSaved() {
  adding.value = false;
  editingId.value = null;
  success(t('sources.saved'));
  load();
}

async function remove(c: CitationDto) {
  const ok = await ask({
    title: t('sources.removeTitle'),
    message: c.source.title ?? '',
    confirmLabel: t('common.delete'),
    danger: true,
  });
  if (!ok) return;
  try {
    await api.removeCitation(c.id);
    citations.value = citations.value.filter((x) => x.id !== c.id);
  } catch {
    error(t('sources.errorSave'));
  }
}

const targetLabel = (c: CitationDto) =>
  c.event ? [eventLabel(c.event.type), c.event.date].filter(Boolean).join(' · ') : t('sources.general');
</script>

<template>
  <div class="space-y-3">
    <p class="text-xs text-slate-500">{{ $t('sources.editorIntro') }}</p>

    <SourceCitationForm v-if="adding" :person="person" @saved="onSaved" @cancel="adding = false" />
    <button
      v-else
      class="w-full rounded-lg border border-dashed border-slate-300 px-3 py-2 text-sm font-medium text-slate-600 transition hover:border-amber-400 hover:bg-amber-50 hover:text-amber-700"
      @click="adding = true; editingId = null"
    >
      + {{ $t('sources.addCitation') }}
    </button>

    <p v-if="!citations.length && !adding" class="py-4 text-center text-sm text-slate-400">{{ $t('sources.empty') }}</p>

    <div v-for="c in citations" :key="c.id">
      <p class="mb-1 text-[11px] font-medium uppercase tracking-wide text-slate-400">{{ targetLabel(c) }}</p>
      <SourceCitationForm
        v-if="editingId === c.id"
        :person="person"
        :citation="c"
        @saved="onSaved"
        @cancel="editingId = null"
      />
      <SourceCitationCard v-else :citation="c">
        <template #actions>
          <div class="flex shrink-0 flex-col gap-1">
            <button class="rounded px-2 py-1 text-xs text-sky-700 hover:bg-sky-50" @click="editingId = c.id; adding = false">
              {{ $t('common.edit') }}
            </button>
            <button class="rounded px-2 py-1 text-xs text-rose-600 hover:bg-rose-50" @click="remove(c)">
              {{ $t('common.delete') }}
            </button>
          </div>
        </template>
      </SourceCitationCard>
    </div>
  </div>
</template>
