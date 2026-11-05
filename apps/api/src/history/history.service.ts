import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { ChangeDto, ChangesetDetailDto, ChangesetDto, HistoryPersonRef } from '@rodno/shared';
import { DataSource } from 'typeorm';
import { currentTransaction, runInChangeset } from './tx-context';

/** Tabele, które wolno przywracać (te same, na których wiszą triggery historii). */
const RESTORABLE = new Set([
  'individuals',
  'partnerships',
  'parent_child',
  'events',
  'event_participants',
  'media',
  'media_tags',
  'places',
  'sources',
  'citations',
]);

/** Pola pomijane w podglądzie różnic (techniczne). */
const HIDDEN_FIELDS = new Set(['id', 'treeId', 'createdAt', 'updatedAt']);

/** Wyrażenie SQL: identyfikatory osób, których dotyczy wpis `cl` (sama osoba albo końce krawędzi). */
const PERSON_IDS_SQL = `ARRAY[
  CASE WHEN cl."tableName" = 'individuals' THEN cl."rowId"::text END,
  coalesce(cl."after", cl."before")->>'parentId',
  coalesce(cl."after", cl."before")->>'childId',
  coalesce(cl."after", cl."before")->>'partnerAId',
  coalesce(cl."after", cl."before")->>'partnerBId',
  coalesce(cl."after", cl."before")->>'individualId']`;

/** Zestaw cofnięty: wskazany przez późniejsze „cofnij” albo objęty późniejszym „przywróć stan sprzed” wcześniejszej lub tej zmiany. */
const REVERTED_BY_SQL = `(SELECT r."id" FROM changesets r JOIN changesets t ON t."id" = r."revertOfId"
   WHERE r."createdAt" > cs."createdAt"
     AND ((r."action" = 'history.revert' AND r."revertOfId" = cs."id")
       OR (r."action" = 'history.restore' AND t."createdAt" <= cs."createdAt"))
   ORDER BY r."createdAt" DESC LIMIT 1)`;

type Json = Record<string, unknown>;

interface ChangesetRow {
  id: string;
  action: string;
  subjectId: string | null;
  createdAt: Date;
  revertOfId: string | null;
  userId: string | null;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  displayName: string | null;
  changeCount: string;
  revertedBy: string | null;
}

interface LogRow {
  id: string;
  tableName: string;
  rowId: string;
  op: 'I' | 'U' | 'D';
  before: Json | null;
  after: Json | null;
}

@Injectable()
export class HistoryService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  /** Lista zestawów zmian (najnowsze najpierw), opcjonalnie tylko dotyczących danej osoby. */
  async list(
    treeId: string,
    opts: { personId?: string; before?: string; limit?: number },
  ): Promise<ChangesetDto[]> {
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
    const rows: ChangesetRow[] = await this.ds.query(
      `SELECT cs."id", cs."action", cs."subjectId", cs."createdAt", cs."revertOfId", cs."userId",
              u."email", u."firstName", u."lastName", u."displayName",
              (SELECT count(*) FROM change_log cl WHERE cl."changesetId" = cs."id") AS "changeCount",
              ${REVERTED_BY_SQL} AS "revertedBy"
         FROM changesets cs
         LEFT JOIN users u ON u."id" = cs."userId"
        WHERE (cs."treeId" = $1 OR cs."treeId" IS NULL)
          AND ($2::timestamptz IS NULL OR cs."createdAt" < $2::timestamptz)
          AND ($3::text IS NULL OR EXISTS (
                SELECT 1 FROM change_log cl
                 WHERE cl."changesetId" = cs."id" AND $3::text = ANY(${PERSON_IDS_SQL})))
        ORDER BY cs."createdAt" DESC
        LIMIT $4`,
      [treeId, opts.before ?? null, opts.personId ?? null, limit],
    );
    const people = await this.peopleFor(rows.map((r) => r.id));
    return rows.map((r) => this.toDto(r, people.get(r.id) ?? []));
  }

  /** Szczegóły zestawu: lista zmienionych wierszy z różnicami pól. */
  async detail(id: string): Promise<ChangesetDetailDto> {
    const cs = await this.loadChangeset(id);
    const logs: LogRow[] = await this.ds.query(
      `SELECT "id", "tableName", "rowId", "op", "before", "after" FROM change_log WHERE "changesetId" = $1 ORDER BY "id"`,
      [id],
    );
    const ids = new Set<string>();
    for (const l of logs) {
      const row = l.after ?? l.before ?? {};
      if (l.tableName === 'individuals') ids.add(l.rowId);
      for (const k of ['parentId', 'childId', 'partnerAId', 'partnerBId', 'individualId']) {
        if (typeof row[k] === 'string') ids.add(row[k] as string);
      }
    }
    const names = await this.names([...ids]);
    const people = await this.peopleFor([id]);
    // porównanie w SQL: Date z drivera gubi mikrosekundy i liczyłby sam zestaw jako późniejszy
    const [{ later }]: Array<{ later: string }> = await this.ds.query(
      `SELECT count(*) AS later FROM changesets c, changesets me
        WHERE me."id" = $1 AND c."createdAt" > me."createdAt"
          AND (c."treeId" = me."treeId" OR c."treeId" IS NULL OR me."treeId" IS NULL)`,
      [id],
    );
    return {
      ...this.toDto(cs, people.get(id) ?? []),
      laterCount: Number(later),
      changes: logs.map((l) => this.toChange(l, names)),
    };
  }

  /** Cofnij jeden zestaw zmian. Odmawia, gdy te same wiersze zmieniono później (wtedy: przywróć stan sprzed). */
  async revert(id: string, userId: string | null): Promise<void> {
    const cs = await this.loadChangeset(id);
    const conflicts: Array<{ id: string }> = await this.ds.query(
      `SELECT DISTINCT later."changesetId" AS id
         FROM change_log mine
         JOIN change_log later ON later."tableName" = mine."tableName" AND later."rowId" = mine."rowId"
              AND later."id" > mine."id" AND later."changesetId" <> mine."changesetId"
        WHERE mine."changesetId" = $1`,
      [id],
    );
    if (conflicts.length) {
      throw new ConflictException({
        message: 'Te same dane zmieniono później. Użyj przywrócenia stanu sprzed tej zmiany.',
        laterChangesets: conflicts.map((c) => c.id),
      });
    }
    await runInChangeset(
      this.ds,
      { userId, action: 'history.revert', subjectId: cs.subjectId },
      async () => {
        const m = currentTransaction()!;
        const rows: Array<{ tableName: string; rowId: string; before: Json | null }> = await m.query(
          `SELECT DISTINCT ON ("tableName", "rowId") "tableName", "rowId", "before"
             FROM change_log WHERE "changesetId" = $1 ORDER BY "tableName", "rowId", "id"`,
          [id],
        );
        await this.restoreRows(rows);
        await m.query(`UPDATE changesets SET "revertOfId" = $1 WHERE "txid" = txid_current()`, [id]);
      },
    );
  }

  /** Przywróć stan drzewa sprzed danego zestawu: cofa ten zestaw i wszystkie późniejsze (jako jedna nowa zmiana, też odwracalna). */
  async restoreBefore(id: string, userId: string | null): Promise<void> {
    const cs = await this.loadChangeset(id);
    const treeId = await this.treeOf(id);
    await runInChangeset(
      this.ds,
      { userId, action: 'history.restore', subjectId: cs.subjectId },
      async () => {
        const m = currentTransaction()!;
        const rows: Array<{ tableName: string; rowId: string; before: Json | null }> = await m.query(
          `SELECT DISTINCT ON (cl."tableName", cl."rowId") cl."tableName", cl."rowId", cl."before"
             FROM change_log cl
             JOIN changesets c ON c."id" = cl."changesetId"
            WHERE cl."id" >= (SELECT min("id") FROM change_log WHERE "changesetId" = $1)
              AND ($2::uuid IS NULL OR c."treeId" = $2 OR c."treeId" IS NULL)
            ORDER BY cl."tableName", cl."rowId", cl."id"`,
          [id, treeId],
        );
        await this.restoreRows(rows);
        await m.query(`UPDATE changesets SET "revertOfId" = $1 WHERE "txid" = txid_current()`, [id]);
      },
    );
  }

  /* ------------------------------------ pomocnicze ------------------------------------ */

  private async restoreRows(rows: Array<{ tableName: string; rowId: string; before: Json | null }>): Promise<void> {
    const m = currentTransaction()!;
    for (const r of rows) {
      if (!RESTORABLE.has(r.tableName)) continue;
      await m.query(`SELECT rodno_restore_row($1, $2, $3::jsonb)`, [
        r.tableName,
        r.rowId,
        r.before ? JSON.stringify(r.before) : null,
      ]);
    }
  }

  private async loadChangeset(id: string): Promise<ChangesetRow> {
    const rows: ChangesetRow[] = await this.ds.query(
      `SELECT cs."id", cs."action", cs."subjectId", cs."createdAt", cs."revertOfId", cs."userId",
              u."email", u."firstName", u."lastName", u."displayName",
              (SELECT count(*) FROM change_log cl WHERE cl."changesetId" = cs."id") AS "changeCount",
              ${REVERTED_BY_SQL} AS "revertedBy"
         FROM changesets cs LEFT JOIN users u ON u."id" = cs."userId"
        WHERE cs."id" = $1`,
      [id],
    );
    if (!rows[0]) throw new NotFoundException('Nie ma takiej zmiany.');
    return rows[0];
  }

  private async treeOf(id: string): Promise<string | null> {
    const rows: Array<{ treeId: string | null }> = await this.ds.query(
      `SELECT "treeId" FROM changesets WHERE "id" = $1`,
      [id],
    );
    return rows[0]?.treeId ?? null;
  }

  /** Osoby, których dotyczą zestawy (do 8 na zestaw). */
  private async peopleFor(changesetIds: string[]): Promise<Map<string, HistoryPersonRef[]>> {
    const out = new Map<string, HistoryPersonRef[]>();
    if (!changesetIds.length) return out;
    const rows: Array<{ changesetId: string; pid: string }> = await this.ds.query(
      `SELECT DISTINCT cl."changesetId", p.pid
         FROM change_log cl
         CROSS JOIN LATERAL unnest(${PERSON_IDS_SQL}) AS p(pid)
        WHERE cl."changesetId" = ANY($1::uuid[]) AND p.pid IS NOT NULL`,
      [changesetIds],
    );
    const names = await this.names([...new Set(rows.map((r) => r.pid))]);
    for (const r of rows) {
      const arr = out.get(r.changesetId) ?? [];
      if (arr.length < 8) arr.push({ id: r.pid, name: names.get(r.pid) ?? '…' });
      out.set(r.changesetId, arr);
    }
    return out;
  }

  /** Nazwy osób (także usuniętych; dla skasowanych na twardo ostatnia nazwa z historii). */
  private async names(ids: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const uuids = ids.filter((x) => /^[0-9a-f-]{36}$/i.test(x));
    if (!uuids.length) return out;
    const rows: Array<{ id: string; name: string }> = await this.ds.query(
      `SELECT "id", "primaryName" AS name FROM individuals WHERE "id" = ANY($1::uuid[])`,
      [uuids],
    );
    for (const r of rows) out.set(r.id, r.name);
    const missing = uuids.filter((x) => !out.has(x));
    if (missing.length) {
      const gone: Array<{ id: string; name: string }> = await this.ds.query(
        `SELECT DISTINCT ON ("rowId") "rowId" AS id, coalesce("after", "before")->>'primaryName' AS name
           FROM change_log WHERE "tableName" = 'individuals' AND "rowId" = ANY($1::uuid[])
          ORDER BY "rowId", "id" DESC`,
        [missing],
      );
      for (const r of gone) out.set(r.id, r.name);
    }
    return out;
  }

  private toDto(r: ChangesetRow, people: HistoryPersonRef[]): ChangesetDto {
    const userName =
      [r.firstName, r.lastName].filter(Boolean).join(' ') || r.displayName || r.email || null;
    return {
      id: r.id,
      action: r.action,
      subjectId: r.subjectId,
      createdAt: new Date(r.createdAt).toISOString(),
      user: r.userId ? { id: r.userId, name: userName ?? '…' } : null,
      changeCount: Number(r.changeCount),
      revertOfId: r.revertOfId,
      revertedById: r.revertedBy,
      people,
    };
  }

  private toChange(l: LogRow, names: Map<string, string>): ChangeDto {
    const before = l.before ?? {};
    const after = l.after ?? {};
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    const fields: ChangeDto['fields'] = [];
    for (const k of keys) {
      if (HIDDEN_FIELDS.has(k)) continue;
      const b = before[k] ?? null;
      const a = after[k] ?? null;
      if (l.op === 'U' && JSON.stringify(b) === JSON.stringify(a)) continue;
      if (l.op !== 'U' && a === null && b === null) continue;
      fields.push({ field: k, before: l.op === 'I' ? null : b, after: l.op === 'D' ? null : a });
    }
    return {
      id: l.id,
      table: l.tableName,
      rowId: l.rowId,
      op: l.op,
      summary: this.summary(l.tableName, l.after ?? l.before ?? {}, names),
      fields,
    };
  }

  /** Krótki opis wiersza do listy zmian. */
  private summary(table: string, row: Json, names: Map<string, string>): string {
    const n = (k: string): string => (typeof row[k] === 'string' ? names.get(row[k] as string) ?? '…' : '…');
    const date = (row.date as { raw?: string } | null)?.raw ?? '';
    switch (table) {
      case 'individuals':
        return String(row.primaryName ?? '…');
      case 'partnerships':
        return `${n('partnerAId')} + ${n('partnerBId')}`;
      case 'parent_child':
        return `${n('parentId')} → ${n('childId')}`;
      case 'events':
        return [row.type, date, row.placeName].filter(Boolean).join(' · ');
      case 'event_participants':
      case 'media_tags':
        return row.individualId ? n('individualId') : String(row.name ?? '…');
      case 'media':
        return String(row.title ?? row.filename ?? row.caption ?? '…');
      case 'places':
        return String(row.name ?? '…');
      case 'sources':
        return String(row.title ?? '…');
      case 'citations':
        return String(row.page ?? row.title ?? '…');
      default:
        return row.id ? String(row.id) : '…';
    }
  }
}
