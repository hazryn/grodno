import {
  Body,
  Controller,
  Delete,
  Param,
  ParseUUIDPipe,
  Patch,
  Put,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { GedcomDateValue, MediaDto, MediaTagDto } from '@rodno/shared';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ReadOnlyGuard } from '../auth/read-only.guard';
import { ChangesetInterceptor } from '../history/changeset.interceptor';
import { IndividualsService } from './individuals.service';

/** Operacje na pojedynczym obiekcie medialnym (opis, data, oznaczenia, usuwanie). */
@UseGuards(JwtAuthGuard, ReadOnlyGuard)
@UseInterceptors(ChangesetInterceptor)
@Controller('media')
export class MediaController {
  constructor(private readonly service: IndividualsService) {}

  /** Edytuj tytuł / opis / transkrypcję / datę zdjęcia. */
  @Patch(':id')
  patch(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: { title?: string | null; caption?: string | null; transcription?: string | null; takenDate?: GedcomDateValue | string | null },
  ): Promise<MediaDto> {
    return this.service.patchMedia(id, body);
  }

  /** Zastąp cały zestaw oznaczeń osób na zdjęciu. */
  @Put(':id/tags')
  putTags(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: { tags: Array<Partial<MediaTagDto>> },
  ): Promise<MediaDto> {
    return this.service.putMediaTags(id, body.tags ?? []);
  }

  /** Usuń zdjęcie (obiekt MinIO + wiersz + oznaczenia). */
  @Delete(':id')
  remove(@Param('id', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.service.deleteMedia(id);
  }
}
