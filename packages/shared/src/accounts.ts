/** Konta i role (panel admina). */

/** Rola konta: `admin` zarządza kontami, `member` to zwykły edytor drzewa, `viewer` tylko przegląda. */
export type UserRole = 'admin' | 'member' | 'viewer';

/** Body `POST /admin/users`: nowe konto zakładane przez admina (hasło ustawia osoba z linku w mailu). */
export interface CreateAccountBody {
  email: string;
  firstName: string;
  lastName: string;
  role: UserRole;
  individualId?: string | null;
  /** Język maila z zaproszeniem i domyślny język interfejsu konta. */
  locale: 'pl' | 'en' | 'de';
}
