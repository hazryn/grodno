import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Request } from 'express';
import { from, lastValueFrom, type Observable } from 'rxjs';
import { DataSource } from 'typeorm';
import { runInChangeset } from './tx-context';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Nazwa akcji z kontrolera i metody, np. IndividualsController.update → `individuals.update`. */
function actionKey(ctx: ExecutionContext): string {
  const ctrl = ctx.getClass().name.replace(/Controller$/, '');
  return `${ctrl.charAt(0).toLowerCase()}${ctrl.slice(1)}.${ctx.getHandler().name}`;
}

/**
 * Każde żądanie zapisu (POST/PATCH/PUT/DELETE) wykonuje się w jednej transakcji opisanej jako zestaw zmian historii: kto (z JWT), jaka akcja, której osoby/obiektu dotyczy (`:id` z trasy). Błąd w trakcie cofa całość.
 */
@Injectable()
export class ChangesetInterceptor implements NestInterceptor {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<Request & { user?: { sub?: string } }>();
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next.handle();
    const id = typeof req.params?.id === 'string' && UUID.test(req.params.id) ? req.params.id : null;
    return from(
      runInChangeset(
        this.ds,
        { userId: req.user?.sub ?? null, action: actionKey(ctx), subjectId: id },
        () => lastValueFrom(next.handle(), { defaultValue: undefined }),
      ),
    );
  }
}
