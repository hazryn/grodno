import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Oryginał zdjęcia do pobrania: media.originalKey trzyma plik w pełnej rozdzielczości, gdy storageKey to pomniejszona kopia do wyświetlania.
 */
export class MediaOriginalKey1793564129091 implements MigrationInterface {
    name = 'MediaOriginalKey1793564129091'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "media" ADD "originalKey" character varying`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "media" DROP COLUMN "originalKey"`);
    }
}
