import { Controller, Get, ParseUUIDPipe, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { normalizeLocale } from '@rodno/shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { MapService } from './map.service';

const gzipAsync = promisify(gzip);

/** Mapa rodzinna: miejsca ze współrzędnymi i zdarzenia osób (tylko odczyt). */
@UseGuards(JwtAuthGuard)
@Controller('map')
export class MapController {
  constructor(private readonly service: MapService) {}

  /** Całe drzewo to kilka MB JSON-a, a API nie ma globalnej kompresji: odpowiedź pakujemy gzipem tutaj (zwykle ok. 6 razy mniej danych na telefonie). */
  @Get()
  async get(
    @Req() req: Request,
    @Res() res: Response,
    @Query('treeId', new ParseUUIDPipe()) treeId: string,
  ): Promise<void> {
    const locale = normalizeLocale((req as Request & { user?: { locale?: string } }).user?.locale);
    const body = JSON.stringify(await this.service.load(treeId, locale));
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'private, no-cache');
    res.setHeader('Vary', 'Accept-Encoding');
    if (/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) {
      res.setHeader('Content-Encoding', 'gzip');
      res.end(await gzipAsync(body));
    } else res.end(body);
  }
}
