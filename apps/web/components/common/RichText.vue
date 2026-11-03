<script setup lang="ts">
/**
 * Prosty tekst z lekkim formatowaniem (podzbiór Markdown) dla not biograficznych: akapity rozdzielone pustą linią, listy z linii zaczynających się od „- ” albo „* ”, **pogrubienie** i *kursywa*. Bez v-html: tekst jest renderowany jako węzły Vue, więc HTML w treści się nie wykona.
 * Tag: <CommonRichText>.
 */
const props = defineProps<{ text: string }>();

type Inline = { text: string; bold: boolean; italic: boolean };
type Block = { type: 'p'; lines: Inline[][] } | { type: 'ul'; items: Inline[][] };

const BULLET = /^\s*[-*•]\s+/;

function parseInline(line: string): Inline[] {
  const out: Inline[] = [];
  // **pogrubienie** albo *kursywa*; reszta jako zwykły tekst
  const re = /\*\*(.+?)\*\*|\*(.+?)\*/g;
  let last = 0;
  for (const m of line.matchAll(re)) {
    if (m.index! > last) out.push({ text: line.slice(last, m.index), bold: false, italic: false });
    out.push(m[1] !== undefined ? { text: m[1], bold: true, italic: false } : { text: m[2]!, bold: false, italic: true });
    last = m.index! + m[0].length;
  }
  if (last < line.length) out.push({ text: line.slice(last), bold: false, italic: false });
  return out;
}

const blocks = computed<Block[]>(() => {
  const res: Block[] = [];
  for (const chunk of props.text.replace(/\r\n/g, '\n').split(/\n\s*\n/)) {
    const lines = chunk.split('\n').filter((l) => l.trim());
    let para: string[] = [];
    let list: string[] = [];
    const flushPara = () => {
      if (para.length) res.push({ type: 'p', lines: para.map(parseInline) });
      para = [];
    };
    const flushList = () => {
      if (list.length) res.push({ type: 'ul', items: list.map(parseInline) });
      list = [];
    };
    for (const l of lines) {
      if (BULLET.test(l)) {
        flushPara();
        list.push(l.replace(BULLET, ''));
      } else {
        flushList();
        para.push(l);
      }
    }
    flushPara();
    flushList();
  }
  return res;
});

const cls = (s: Inline) => [s.bold && 'font-semibold text-slate-700', s.italic && 'italic'];
</script>

<template>
  <div class="space-y-2.5">
    <template v-for="(b, bi) in blocks" :key="bi">
      <p v-if="b.type === 'p'">
        <template v-for="(line, li) in b.lines" :key="li">
          <br v-if="li" />
          <span v-for="(s, si) in line" :key="si" :class="cls(s)">{{ s.text }}</span>
        </template>
      </p>
      <ul v-else class="space-y-1.5">
        <li v-for="(item, ii) in b.items" :key="ii" class="relative pl-5">
          <span class="absolute left-1 top-[0.6em] h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />
          <span v-for="(s, si) in item" :key="si" :class="cls(s)">{{ s.text }}</span>
        </li>
      </ul>
    </template>
  </div>
</template>
