import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Transkrypcja / tłumaczenie treści zdjęcia (np. aktu metrykalnego), pokazywana w lightboksie galerii.
 */
export class MediaTranscription1793622863830 implements MigrationInterface {
    name = 'MediaTranscription1793622863830'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "media" ADD "transcription" text`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "media" DROP COLUMN "transcription"`);
    }
}
