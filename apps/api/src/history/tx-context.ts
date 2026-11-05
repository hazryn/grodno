import { AsyncLocalStorage } from 'node:async_hooks';
import { Repository, type DataSource, type EntityManager } from 'typeorm';

/**
 * Transakcja na całe żądanie zapisu, bez przepisywania serwisów: repozytoria TypeORM (wstrzykiwane przez @InjectRepository) pytają o `manager` przez getter, który w obrębie `runInChangeset` zwraca menedżera transakcji z AsyncLocalStorage. Dzięki temu wszystkie zapisy jednego żądania trafiają do jednej transakcji, a trigger historii grupuje je w jeden zestaw zmian.
 */
const storage = new AsyncLocalStorage<EntityManager>();
const ORIGINAL = Symbol('rodno.originalManager');

type PatchedRepo = { [ORIGINAL]?: EntityManager };

let patched = false;

/** Wołać raz, przed utworzeniem aplikacji Nest (zanim powstaną repozytoria). */
export function patchRepositoriesForTransactions(): void {
  if (patched) return;
  patched = true;
  Object.defineProperty(Repository.prototype, 'manager', {
    configurable: true,
    get(this: PatchedRepo): EntityManager | undefined {
      const own = this[ORIGINAL];
      const tx = storage.getStore();
      return tx && own && tx.connection === own.connection ? tx : own;
    },
    set(this: PatchedRepo, manager: EntityManager) {
      this[ORIGINAL] = manager;
    },
  });
}

/** Opis zestawu zmian zapisywany w `changesets`. */
export interface ChangeContext {
  userId?: string | null;
  action: string;
  subjectId?: string | null;
  label?: string | null;
}

/** Uruchom `fn` w jednej transakcji opisanej jako zestaw zmian. Zagnieżdżone wywołania dołączają do zewnętrznej transakcji. */
export async function runInChangeset<T>(
  ds: DataSource,
  ctx: ChangeContext,
  fn: () => Promise<T>,
): Promise<T> {
  if (storage.getStore()) return fn();
  return ds.transaction(async (m) => {
    await m.query(
      `SELECT set_config('rodno.user_id', $1, true), set_config('rodno.action', $2, true),
              set_config('rodno.subject_id', $3, true), set_config('rodno.label', $4, true)`,
      [ctx.userId ?? '', ctx.action, ctx.subjectId ?? '', ctx.label ?? ''],
    );
    return storage.run(m, fn);
  });
}

/** Menedżer bieżącej transakcji żądania (jeśli jest). */
export function currentTransaction(): EntityManager | undefined {
  return storage.getStore();
}
