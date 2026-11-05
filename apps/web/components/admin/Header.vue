<script setup lang="ts">
/** Nagłówek panelu admina z zakładkami (konta, historia zmian, duplikaty). */
const config = useRuntimeConfig();
const localePath = useLocalePath();
const route = useRoute();

const TABS = [
  { to: '/admin/users', label: 'adminNav.users' },
  { to: '/admin/history', label: 'adminNav.history' },
  { to: '/admin/duplicates', label: 'adminNav.duplicates' },
] as const;

const isActive = (to: string): boolean => route.path.endsWith(to);
</script>

<template>
  <header class="border-b border-slate-200 bg-white shadow-sm">
    <div class="flex items-center justify-between px-5 py-3">
      <span class="text-lg font-bold tracking-tight text-amber-500">{{ config.public.appTitle }}</span>
      <NuxtLink
        :to="localePath('/tree')"
        class="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-500 transition hover:bg-slate-50"
      >
        {{ $t('admin.back') }}
      </NuxtLink>
    </div>
    <nav class="flex gap-1 overflow-x-auto px-4">
      <NuxtLink
        v-for="tab in TABS"
        :key="tab.to"
        :to="localePath(tab.to)"
        class="whitespace-nowrap border-b-2 px-3 pb-2 pt-1 text-sm font-medium transition"
        :class="isActive(tab.to) ? 'border-amber-500 text-amber-700' : 'border-transparent text-slate-500 hover:text-slate-700'"
      >
        {{ $t(tab.label) }}
      </NuxtLink>
    </nav>
  </header>
</template>
