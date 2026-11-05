import type { CreateAccountBody, UserRole } from '@rodno/shared';
import type { AdminUser } from './useApi';
// Import jawny (nie auto-import), bo auto-import tego composable bywał gubiony przy HMR.
import { useApiBase } from './useApiBase';

/** Konto w panelu admina z danymi o zaproszeniu (pola dokładane przez endpointy kont). */
export interface AdminAccount extends AdminUser {
  role: UserRole;
  /** Ostatnie zaproszenie wysłane przez admina (null = konto z prośby o dostęp). */
  invitedAt: string | null;
  /** Bez hasła można ponowić zaproszenie. */
  hasPassword: boolean;
}

/** Role w kolejności od najszerszych uprawnień; etykiety/opisy to klucze i18n, `cls` to kolor odznaki. */
export const ACCOUNT_ROLES: ReadonlyArray<{ value: UserRole; label: string; hint: string; cls: string }> = [
  { value: 'admin', label: 'admin.accounts.roleAdmin', hint: 'admin.accounts.roleAdminHint', cls: 'bg-sky-100 text-sky-700' },
  { value: 'member', label: 'admin.accounts.roleMember', hint: 'admin.accounts.roleMemberHint', cls: 'bg-emerald-100 text-emerald-700' },
  { value: 'viewer', label: 'admin.accounts.roleViewer', hint: 'admin.accounts.roleViewerHint', cls: 'bg-slate-100 text-slate-600' },
];

/** Opis roli (nieznana rola z bazy traktowana jak edytor, bo tak działa API). */
export function accountRole(role: string) {
  return ACCOUNT_ROLES.find((r) => r.value === role) ?? ACCOUNT_ROLES[1];
}

/** Zarządzanie kontami w panelu admina: lista, zakładanie z zaproszeniem, rola, ponowne zaproszenie. */
export function useAccountsApi() {
  const base = useApiBase();
  // Token z cookie (czytelne, działa też w SSR) → nagłówek Bearer na każdym żądaniu.
  const token = useCookie<string | null>('rodno_token');
  const headers = (): Record<string, string> =>
    token.value ? { Authorization: `Bearer ${token.value}` } : {};

  return {
    list: () => $fetch<AdminAccount[]>(`${base}/admin/users`, { headers: headers() }),

    /** 409 = konto z tym adresem już istnieje. */
    create: (body: CreateAccountBody) =>
      $fetch<AdminAccount>(`${base}/admin/users`, { method: 'POST', body, headers: headers() }),

    changeRole: (userId: string, role: UserRole) =>
      $fetch<AdminAccount>(`${base}/admin/users/${userId}/role`, {
        method: 'PATCH',
        body: { role },
        headers: headers(),
      }),

    resendInvite: (userId: string) =>
      $fetch<AdminAccount>(`${base}/admin/users/${userId}/resend-invite`, {
        method: 'POST',
        headers: headers(),
      }),
  };
}

/** Status HTTP z błędu $fetch (np. 409 przy duplikacie e-maila). */
export function fetchErrorStatus(err: unknown): number | undefined {
  const e = err as { statusCode?: number; status?: number; response?: { status?: number } };
  return e?.statusCode ?? e?.status ?? e?.response?.status;
}
