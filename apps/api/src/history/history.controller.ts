import { Controller, Get, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { ChangesetDetailDto, ChangesetDto } from '@rodno/shared';
import { AdminGuard } from '../auth/admin.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { HistoryService } from './history.service';

type AuthedRequest = Request & { user?: { sub?: string } };

/** Historia zmian drzewa (tylko admin): podgląd, cofnięcie pojedynczej zmiany, przywrócenie stanu sprzed zmiany. */
@UseGuards(JwtAuthGuard, AdminGuard)
@Controller('history')
export class HistoryController {
  constructor(private readonly service: HistoryService) {}

  @Get()
  list(
    @Query('treeId', new ParseUUIDPipe()) treeId: string,
    @Query('personId') personId?: string,
    @Query('before') before?: string,
    @Query('limit') limit?: string,
  ): Promise<ChangesetDto[]> {
    return this.service.list(treeId, {
      personId: personId || undefined,
      before: before || undefined,
      limit: limit ? Number.parseInt(limit, 10) : undefined,
    });
  }

  @Get(':id')
  detail(@Param('id', new ParseUUIDPipe()) id: string): Promise<ChangesetDetailDto> {
    return this.service.detail(id);
  }

  @Post(':id/revert')
  revert(@Req() req: AuthedRequest, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.service.revert(id, req.user?.sub ?? null);
  }

  @Post(':id/restore-before')
  restoreBefore(@Req() req: AuthedRequest, @Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.service.restoreBefore(id, req.user?.sub ?? null);
  }
}
