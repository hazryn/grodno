import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Osoba-hipoteza: NULL = osoba pewna, tekst = miejsce osoby w drzewie jest tylko hipotezą, a tekst mówi dlaczego i jak to zweryfikować. Kafelek drzewa dostaje przerywaną ramkę i znaczek „?”.
 */
export class IndividualHypothesis1793889682589 implements MigrationInterface {
    name = 'IndividualHypothesis1793889682589'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "individuals" ADD "hypothesis" text`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "individuals" DROP COLUMN "hypothesis"`);
    }
}
