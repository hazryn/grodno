import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { Request } from 'express';

/** Konto „viewer” tylko przegląda drzewo: blokuje zapisy (POST/PATCH/PUT/DELETE). Używaj PO JwtAuthGuard: @UseGuards(JwtAuthGuard, ReadOnlyGuard). */
@Injectable()
export class ReadOnlyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request & { user?: { role?: string } }>();
    if (req.user?.role === 'viewer' && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      throw new ForbiddenException('Konto tylko do odczytu.');
    }
    return true;
  }
}
