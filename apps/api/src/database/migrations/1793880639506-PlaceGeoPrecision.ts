import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Dokładność współrzędnych miejsca po geokodowaniu (GeoNames): 'place' = miejscowość, 'region' = województwo/stan/hrabstwo, 'country' = sam kraj. Mapa rysuje przybliżone punkty osobno.
 */
export class PlaceGeoPrecision1793880639506 implements MigrationInterface {
  name = 'PlaceGeoPrecision1793880639506';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "places" ADD "geoPrecision" character varying(8)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "places" DROP COLUMN "geoPrecision"`);
  }
}
