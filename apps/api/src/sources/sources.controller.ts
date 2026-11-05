import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { CitationDto, CitationInput, SourceDto, SourceInput } from '@rodno/shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ReadOnlyGuard } from '../auth/read-only.guard';
import { ChangesetInterceptor } from '../history/changeset.interceptor';
import { SourcesService } from './sources.service';

/** Źródła drzewa (księgi, akta, strony WWW…). */
@UseGuards(JwtAuthGuard, ReadOnlyGuard)
@UseInterceptors(ChangesetInterceptor)
@Controller('sources')
export class SourcesController {
  constructor(private readonly service: SourcesService) {}

  @Get()
  list(@Query('treeId', new ParseUUIDPipe()) treeId: string, @Query('search') search?: string): Promise<SourceDto[]> {
    return this.service.list(treeId, search);
  }

  @Get(':id')
  get(@Param('id', new ParseUUIDPipe()) id: string): Promise<SourceDto & { citations: CitationDto[] }> {
    return this.service.getSource(id);
  }

  @Post()
  create(@Body() body: SourceInput): Promise<SourceDto> {
    return this.service.createSource(body);
  }

  @Patch(':id')
  update(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: SourceInput): Promise<SourceDto> {
    return this.service.updateSource(id, body);
  }

  @Delete(':id')
  remove(@Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.service.removeSource(id);
  }
}

/** Cytowania: źródło przypięte do osoby albo jej zdarzenia. */
@UseGuards(JwtAuthGuard, ReadOnlyGuard)
@UseInterceptors(ChangesetInterceptor)
@Controller('citations')
export class CitationsController {
  constructor(private readonly service: SourcesService) {}

  /** Cytowania osoby (ogólne, przy jej zdarzeniach i przy zdarzeniach jej związków). */
  @Get()
  forIndividual(@Query('individualId', new ParseUUIDPipe()) individualId: string): Promise<CitationDto[]> {
    return this.service.forIndividual(individualId);
  }

  @Post()
  create(@Body() body: CitationInput & { treeId?: string }): Promise<CitationDto> {
    return this.service.createCitation(body, body.treeId);
  }

  @Patch(':id')
  update(@Param('id', new ParseUUIDPipe()) id: string, @Body() body: CitationInput): Promise<CitationDto> {
    return this.service.updateCitation(id, body);
  }

  @Delete(':id')
  remove(@Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.service.removeCitation(id);
  }
}
