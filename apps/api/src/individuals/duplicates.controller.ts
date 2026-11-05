import { Body, Controller, Get, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import type { DuplicatePairDto, Locale } from '@rodno/shared';
import { normalizeLocale } from '@rodno/shared';
import { AdminGuard } from '../auth/admin.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { GraphService } from './graph.service';

type AuthedRequest = Request & { user?: { sub?: string; locale?: string } };

/** Możliwe duplikaty osób (tylko admin): lista par i oznaczanie „to nie duplikat”. Scalanie: POST /individuals/:id/merge. */
@UseGuards(JwtAuthGuard, AdminGuard)
@Controller('duplicates')
export class DuplicatesController {
  constructor(private readonly graph: GraphService) {}

  @Get()
  list(@Req() req: AuthedRequest, @Query('treeId', new ParseUUIDPipe()) treeId: string): Promise<DuplicatePairDto[]> {
    const locale: Locale = normalizeLocale(req.user?.locale);
    return this.graph.duplicates(treeId, locale);
  }

  @Post('dismiss')
  async dismiss(
    @Req() req: AuthedRequest,
    @Body() body: { treeId: string; aId: string; bId: string },
  ): Promise<void> {
    await this.graph.dismissDuplicate(body.treeId, body.aId, body.bId, req.user?.sub ?? null);
  }
}
