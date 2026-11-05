import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Tabele genealogiczne objęte historią zmian (triggery zapisują stan wiersza przed i po). */
const AUDITED_TABLES = [
  'individuals',
  'partnerships',
  'parent_child',
  'events',
  'event_participants',
  'media',
  'media_tags',
  'places',
  'sources',
];

/**
 * Historia zmian: każda transakcja zapisująca do tabel genealogicznych to jeden `changeset`, a każdy zmieniony wiersz to wpis `change_log` (stan przed i po jako jsonb). Triggery łapią też ręczny SQL, nie tylko API. API ustawia w transakcji `rodno.user_id`, `rodno.action`, `rodno.subject_id` (set_config lokalnie), żeby zestaw miał autora i opis.
 */
export class ChangeHistory1793879885697 implements MigrationInterface {
  name = 'ChangeHistory1793879885697';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "changesets" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "txid" bigint NOT NULL,
        "treeId" uuid,
        "userId" uuid,
        "action" character varying(64) NOT NULL DEFAULT 'sql',
        "subjectId" uuid,
        "label" text,
        "revertOfId" uuid,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_changesets" PRIMARY KEY ("id"))`);
    await q.query(`CREATE UNIQUE INDEX "IDX_changesets_txid" ON "changesets" ("txid")`);
    await q.query(`CREATE INDEX "IDX_changesets_tree_created" ON "changesets" ("treeId", "createdAt" DESC)`);
    await q.query(`CREATE INDEX "IDX_changesets_revert_of" ON "changesets" ("revertOfId")`);

    await q.query(`
      CREATE TABLE "change_log" (
        "id" bigserial NOT NULL,
        "changesetId" uuid NOT NULL,
        "tableName" character varying(64) NOT NULL,
        "rowId" uuid NOT NULL,
        "op" character(1) NOT NULL,
        "before" jsonb,
        "after" jsonb,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT clock_timestamp(),
        CONSTRAINT "PK_change_log" PRIMARY KEY ("id"),
        CONSTRAINT "FK_change_log_changeset" FOREIGN KEY ("changesetId") REFERENCES "changesets"("id") ON DELETE CASCADE)`);
    await q.query(`CREATE INDEX "IDX_change_log_changeset" ON "change_log" ("changesetId")`);
    await q.query(`CREATE INDEX "IDX_change_log_row" ON "change_log" ("tableName", "rowId", "id")`);

    // Trigger: wpis na każdy zmieniony wiersz; zestaw zakładany przy pierwszym zapisie w transakcji. UPDATE bez realnej zmiany (poza updatedAt) jest pomijany. `rodno.audit_off = on` wyłącza zapis (np. import GEDCOM).
    await q.query(`
      CREATE OR REPLACE FUNCTION rodno_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        cs uuid;
        b jsonb;
        a jsonb;
        tid uuid;
      BEGIN
        IF current_setting('rodno.audit_off', true) = 'on' THEN RETURN NULL; END IF;
        IF TG_OP <> 'INSERT' THEN b := to_jsonb(OLD); END IF;
        IF TG_OP <> 'DELETE' THEN a := to_jsonb(NEW); END IF;
        IF TG_OP = 'UPDATE' AND (b - 'updatedAt') = (a - 'updatedAt') THEN RETURN NULL; END IF;
        tid := nullif(coalesce(a->>'treeId', b->>'treeId'), '')::uuid;
        cs := nullif(current_setting('rodno.changeset_id', true), '')::uuid;
        IF cs IS NULL THEN
          SELECT id INTO cs FROM changesets WHERE txid = txid_current();
          IF cs IS NULL THEN
            INSERT INTO changesets ("txid", "treeId", "userId", "action", "subjectId", "label")
            VALUES (
              txid_current(), tid,
              nullif(current_setting('rodno.user_id', true), '')::uuid,
              coalesce(nullif(current_setting('rodno.action', true), ''), 'sql'),
              nullif(current_setting('rodno.subject_id', true), '')::uuid,
              nullif(current_setting('rodno.label', true), ''))
            RETURNING id INTO cs;
          END IF;
          PERFORM set_config('rodno.changeset_id', cs::text, true);
        END IF;
        INSERT INTO change_log ("changesetId", "tableName", "rowId", "op", "before", "after")
        VALUES (cs, TG_TABLE_NAME, coalesce(a->>'id', b->>'id')::uuid, left(TG_OP, 1), b, a);
        RETURN NULL;
      END $$`);

    // Przywrócenie wiersza do zadanego stanu: NULL = usuń, inaczej upsert wszystkich kolumn.
    await q.query(`
      CREATE OR REPLACE FUNCTION rodno_restore_row(tbl text, rid uuid, state jsonb) RETURNS void LANGUAGE plpgsql AS $$
      DECLARE
        sets text;
      BEGIN
        IF state IS NULL THEN
          EXECUTE format('DELETE FROM %I WHERE id = $1', tbl) USING rid;
          RETURN;
        END IF;
        SELECT string_agg(format('%I = EXCLUDED.%I', column_name, column_name), ', ')
          INTO sets
          FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = tbl AND column_name <> 'id';
        EXECUTE format(
          'INSERT INTO %I SELECT * FROM jsonb_populate_record(NULL::%I, $1) ON CONFLICT (id) DO UPDATE SET %s',
          tbl, tbl, sets) USING state;
      END $$`);

    for (const t of AUDITED_TABLES) {
      await q.query(
        `CREATE TRIGGER "audit_${t}" AFTER INSERT OR UPDATE OR DELETE ON "${t}" FOR EACH ROW EXECUTE FUNCTION rodno_audit()`,
      );
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const t of AUDITED_TABLES) await q.query(`DROP TRIGGER IF EXISTS "audit_${t}" ON "${t}"`);
    await q.query(`DROP FUNCTION IF EXISTS rodno_restore_row(text, uuid, jsonb)`);
    await q.query(`DROP FUNCTION IF EXISTS rodno_audit()`);
    await q.query(`DROP TABLE "change_log"`);
    await q.query(`DROP TABLE "changesets"`);
  }
}
