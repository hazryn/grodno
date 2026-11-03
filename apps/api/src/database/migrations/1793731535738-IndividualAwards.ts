import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Odznaczenia osoby (order, medal, krzyż pamiątkowy) z obrazkiem w MinIO, pokazywane na kafelku i w panelu osoby.
 */
export class IndividualAwards1793731535738 implements MigrationInterface {
    name = 'IndividualAwards1793731535738'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "individuals" ADD "awards" jsonb NOT NULL DEFAULT '[]'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "individuals" DROP COLUMN "awards"`);
    }
}
