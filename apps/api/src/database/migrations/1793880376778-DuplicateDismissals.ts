import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Pary osób oznaczone przez admina jako „to nie duplikat”, żeby nie wracały na liście możliwych duplikatów. Para zapisana w kolejności (mniejsze id, większe id). */
export class DuplicateDismissals1793880376778 implements MigrationInterface {
  name = 'DuplicateDismissals1793880376778';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "duplicate_dismissals" (
        "treeId" uuid NOT NULL,
        "aId" uuid NOT NULL,
        "bId" uuid NOT NULL,
        "userId" uuid,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_duplicate_dismissals" PRIMARY KEY ("aId", "bId"))`);
    await q.query(`CREATE INDEX "IDX_duplicate_dismissals_tree" ON "duplicate_dismissals" ("treeId")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "duplicate_dismissals"`);
  }
}
