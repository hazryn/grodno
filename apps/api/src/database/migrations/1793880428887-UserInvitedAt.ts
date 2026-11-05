import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Konto założone przez admina (zaproszenie mailem): `invitedAt` oznacza, że dostęp jest już przyznany, więc ustawienie hasła z linku od razu aktywuje konto, także bez powiązanej osoby w drzewie.
 */
export class UserInvitedAt1793880428887 implements MigrationInterface {
    name = 'UserInvitedAt1793880428887'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "users" ADD "invitedAt" TIMESTAMP WITH TIME ZONE`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "users" DROP COLUMN "invitedAt"`);
    }
}
