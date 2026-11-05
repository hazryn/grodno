import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Źródła i cytowania. Źródło dostaje archiwum, sygnaturę, link i rodzaj (xref staje się opcjonalny, bo nowe źródła nie pochodzą z GEDCOM). Cytowanie wiąże źródło z osobą albo konkretnym zdarzeniem: strona lub numer aktu, transkrypcja, link, skan z galerii, jakość (GEDCOM QUAY 0–3). Obie tabele są objęte historią zmian.
 */
export class SourcesCitations1793880985327 implements MigrationInterface {
  name = 'SourcesCitations1793880985327';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "sources" ALTER COLUMN "xref" DROP NOT NULL`);
    await q.query(`ALTER TABLE "sources" ADD "type" character varying(32)`);
    await q.query(`ALTER TABLE "sources" ADD "repository" character varying`);
    await q.query(`ALTER TABLE "sources" ADD "callNumber" character varying`);
    await q.query(`ALTER TABLE "sources" ADD "url" character varying`);
    await q.query(`ALTER TABLE "sources" ADD "updatedAt" TIMESTAMP NOT NULL DEFAULT now()`);

    await q.query(`
      CREATE TABLE "citations" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "treeId" uuid NOT NULL,
        "sourceId" uuid NOT NULL,
        "individualId" uuid,
        "eventId" uuid,
        "page" character varying,
        "text" text,
        "url" character varying,
        "mediaId" uuid,
        "quality" smallint,
        "sortOrder" integer NOT NULL DEFAULT 0,
        "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_citations" PRIMARY KEY ("id"))`);
    await q.query(`CREATE INDEX "IDX_citations_tree" ON "citations" ("treeId")`);
    await q.query(`CREATE INDEX "IDX_citations_source" ON "citations" ("sourceId")`);
    await q.query(`CREATE INDEX "IDX_citations_individual" ON "citations" ("individualId")`);
    await q.query(`CREATE INDEX "IDX_citations_event" ON "citations" ("eventId")`);
    await q.query(
      `CREATE TRIGGER "audit_citations" AFTER INSERT OR UPDATE OR DELETE ON "citations" FOR EACH ROW EXECUTE FUNCTION rodno_audit()`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TRIGGER IF EXISTS "audit_citations" ON "citations"`);
    await q.query(`DROP TABLE "citations"`);
    await q.query(`ALTER TABLE "sources" DROP COLUMN "updatedAt"`);
    await q.query(`ALTER TABLE "sources" DROP COLUMN "url"`);
    await q.query(`ALTER TABLE "sources" DROP COLUMN "callNumber"`);
    await q.query(`ALTER TABLE "sources" DROP COLUMN "repository"`);
    await q.query(`ALTER TABLE "sources" DROP COLUMN "type"`);
  }
}
