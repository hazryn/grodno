<script setup lang="ts">
import type { SourceInput, SourceType } from '@rodno/shared';

/** Pola opisu źródła (tytuł, rodzaj, archiwum, sygnatura, autor, link, notatka). v-model: SourceInput. Tag: <SourceFields>. */
const props = defineProps<{ modelValue: SourceInput; types: SourceType[] }>();
const emit = defineEmits<{ (e: 'update:modelValue', v: SourceInput): void }>();

const set = <K extends keyof SourceInput>(k: K, v: SourceInput[K]) => emit('update:modelValue', { ...props.modelValue, [k]: v });
const val = (e: Event) => (e.target as HTMLInputElement).value;

const input = 'w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none transition focus:border-amber-400 focus:ring-2 focus:ring-amber-100';
</script>

<template>
  <div class="space-y-2">
    <input :value="modelValue.title ?? ''" :class="input" :placeholder="$t('sources.titlePlaceholder')" @input="set('title', val($event))" />
    <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <select :value="modelValue.type ?? ''" :class="input" @change="set('type', (val($event) || null) as SourceType | null)">
        <option value="">-</option>
        <option v-for="st in types" :key="st" :value="st">{{ $t(`sources.types.${st}`) }}</option>
      </select>
      <input :value="modelValue.author ?? ''" :class="input" :placeholder="$t('sources.authorPlaceholder')" @input="set('author', val($event))" />
      <input :value="modelValue.repository ?? ''" :class="input" :placeholder="$t('sources.repositoryPlaceholder')" @input="set('repository', val($event))" />
      <input :value="modelValue.callNumber ?? ''" :class="input" :placeholder="$t('sources.callNumberPlaceholder')" @input="set('callNumber', val($event))" />
    </div>
    <input :value="modelValue.url ?? ''" :class="input" :placeholder="$t('sources.urlPlaceholder')" @input="set('url', val($event))" />
    <textarea :value="modelValue.text ?? ''" rows="3" :class="input" :placeholder="$t('sources.notePlaceholder')" @input="set('text', val($event))" />
  </div>
</template>
