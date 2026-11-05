import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Request } from 'express';
import { DataSource } from 'typeorm';

interface TokenPayload {
  sub: string;
  role?: string;
  individualId?: string | null;
  locale?: string;
}

/** Guard Bearer JWT: weryfikuje token i wpina payload do request.user. Rolę, powiązaną osobę i język bierze z bazy, a nie z tokenu, żeby zmiana roli (np. odebranie admina, konto tylko do odczytu) i usunięcie konta działały od razu, bez czekania na wygaśnięcie tokenu. */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    @InjectDataSource() private readonly ds: DataSource,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Brak tokenu');
    }
    const token = header.slice('Bearer '.length);
    let payload: TokenPayload;
    try {
      payload = await this.jwt.verifyAsync<TokenPayload>(token);
    } catch {
      throw new UnauthorizedException('Nieprawidłowy token');
    }
    const rows: Array<{ role: string; isActive: boolean; individualId: string | null; locale: string | null }> =
      await this.ds.query(`SELECT "role", "isActive", "individualId", "locale" FROM users WHERE "id" = $1`, [payload.sub]);
    const current = rows[0];
    if (!current?.isActive) throw new UnauthorizedException('Konto nieaktywne');
    (req as Request & { user?: TokenPayload }).user = {
      ...payload,
      role: current.role,
      individualId: current.individualId,
      locale: current.locale ?? payload.locale,
    };
    return true;
  }
}
