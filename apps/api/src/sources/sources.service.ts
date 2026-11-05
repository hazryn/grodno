import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type { CitationDto, CitationInput, SourceDto, SourceInput, SourceType } from '@rodno/shared';
import { Citation, Event, Individual, Media, Partnership, Source } from '../database/entities';
import { MediaService } from '../media/media.service';

const SOURCE_TYPES: SourceType[] = ['parish', 'civil', 'census', 'military', 'newspaper', 'grave', 'website', 'book', 'family', 'other'];

const clean = (v: string | null | undefined): string | null => (typeof v === 'string' ? v.trim() || null : null);

/** Źródła drzewa i cytowania (osoba albo zdarzenie ↔ miejsce w źródle). */
@Injectable()
export class SourcesService {
  constructor(
    @InjectRepository(Source) private readonly sourceRepo: Repository<Source>,
    @InjectRepository(Citation) private readonly citationRepo: Repository<Citation>,
    @InjectRepository(Event) private readonly eventRepo: Repository<Event>,
    @InjectRepository(Individual) private readonly indiRepo: Repository<Individual>,
    @InjectRepository(Partnership) private readonly partnerRepo: Repository<Partnership>,
    @InjectRepository(Media) private readonly mediaRepo: Repository<Media>,
    private readonly media: MediaService,
  ) {}

  /* ------------------------------------ źródła ------------------------------------ */

  async list(treeId: string, search?: string): Promise<SourceDto[]> {
    const qb = this.sourceRepo
      .createQueryBuilder('s')
      .select('s')
      .addSelect((sub) => sub.select('count(*)').from(Citation, 'c').where('c."sourceId" = s.id'), 'citationCount')
      .where('s."treeId" = :treeId', { treeId });
    for (const [i, w] of (search ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 6).entries()) {
      qb.andWhere(
        `(s.title ILIKE :w${i} OR s.author ILIKE :w${i} OR s.repository ILIKE :w${i} OR s."callNumber" ILIKE :w${i})`,
        { [`w${i}`]: `%${w.replace(/[\\%_]/g, '\\$&')}%` },
      );
    }
    const { entities, raw } = await qb.orderBy('s.title', 'ASC', 'NULLS LAST').getRawAndEntities();
    return entities.map((s, i) => ({ ...this.sourceDto(s), citationCount: Number(raw[i]?.citationCount ?? 0) }));
  }

  async getSource(id: string): Promise<SourceDto & { citations: CitationDto[] }> {
    const s = await this.mustSource(id);
    const cits = await this.citationRepo.find({ where: { sourceId: id }, order: { sortOrder: 'ASC', createdAt: 'ASC' } });
    return { ...this.sourceDto(s), citationCount: cits.length, citations: await this.citationDtos(cits) };
  }

  async createSource(input: SourceInput): Promise<SourceDto> {
    if (!input.treeId) throw new BadRequestException('Brak drzewa.');
    const s = this.sourceRepo.create({ treeId: input.treeId, xref: null });
    this.applySource(s, input);
    if (!s.title) throw new BadRequestException('Podaj tytuł źródła.');
    await this.sourceRepo.save(s);
    return this.sourceDto(s);
  }

  async updateSource(id: string, input: SourceInput): Promise<SourceDto> {
    const s = await this.mustSource(id);
    this.applySource(s, input);
    if (!s.title) throw new BadRequestException('Podaj tytuł źródła.');
    await this.sourceRepo.save(s);
    return this.sourceDto(s);
  }

  async removeSource(id: string): Promise<void> {
    await this.mustSource(id);
    const n = await this.citationRepo.count({ where: { sourceId: id } });
    if (n) throw new ConflictException(`Źródło ma ${n} cytowań. Usuń je najpierw albo przepnij do innego źródła.`);
    await this.sourceRepo.delete(id);
  }

  private applySource(s: Source, input: SourceInput): void {
    if (input.title !== undefined) s.title = clean(input.title);
    if (input.author !== undefined) s.author = clean(input.author);
    if (input.text !== undefined) s.text = clean(input.text);
    if (input.type !== undefined) s.type = input.type && SOURCE_TYPES.includes(input.type) ? input.type : null;
    if (input.repository !== undefined) s.repository = clean(input.repository);
    if (input.callNumber !== undefined) s.callNumber = clean(input.callNumber);
    if (input.url !== undefined) s.url = clean(input.url);
  }

  /* ------------------------------------ cytowania ------------------------------------ */

  /** Cytowania osoby: ogólne, przy jej zdarzeniach i przy zdarzeniach jej związków (ślub). */
  async forIndividual(individualId: string): Promise<CitationDto[]> {
    const partnerships = await this.partnerRepo.find({
      where: [{ partnerAId: individualId }, { partnerBId: individualId }],
      select: ['id'],
    });
    const events = await this.eventRepo.find({
      where: partnerships.length
        ? [{ individualId }, { partnershipId: In(partnerships.map((p) => p.id)) }]
        : { individualId },
      select: ['id'],
    });
    const eventIds = events.map((e) => e.id);
    const cits = await this.citationRepo.find({
      where: eventIds.length ? [{ individualId }, { eventId: In(eventIds) }] : { individualId },
      order: { sortOrder: 'ASC', createdAt: 'ASC' },
    });
    return this.citationDtos(cits);
  }

  async createCitation(input: CitationInput, treeIdHint?: string): Promise<CitationDto> {
    const { individualId, eventId, treeId } = await this.resolveTarget(input.individualId, input.eventId);
    let sourceId = input.sourceId ?? null;
    if (!sourceId && input.source) sourceId = (await this.createSource({ ...input.source, treeId: treeId ?? treeIdHint })).id;
    if (!sourceId) throw new BadRequestException('Wybierz źródło albo podaj nowe.');
    await this.mustSource(sourceId);
    const c = this.citationRepo.create({ treeId, sourceId, individualId, eventId });
    await this.applyCitation(c, input);
    await this.citationRepo.save(c);
    return (await this.citationDtos([c]))[0];
  }

  async updateCitation(id: string, input: CitationInput): Promise<CitationDto> {
    const c = await this.citationRepo.findOne({ where: { id } });
    if (!c) throw new NotFoundException('Nie ma takiego cytowania.');
    if (input.individualId !== undefined || input.eventId !== undefined) {
      const t = await this.resolveTarget(
        input.individualId !== undefined ? input.individualId : c.individualId,
        input.eventId !== undefined ? input.eventId : c.eventId,
      );
      c.individualId = t.individualId;
      c.eventId = t.eventId;
    }
    if (input.sourceId) {
      await this.mustSource(input.sourceId);
      c.sourceId = input.sourceId;
    } else if (input.source) {
      c.sourceId = (await this.createSource({ ...input.source, treeId: c.treeId })).id;
    }
    await this.applyCitation(c, input);
    await this.citationRepo.save(c);
    return (await this.citationDtos([c]))[0];
  }

  async removeCitation(id: string): Promise<void> {
    const c = await this.citationRepo.findOne({ where: { id } });
    if (!c) throw new NotFoundException('Nie ma takiego cytowania.');
    await this.citationRepo.delete(id);
  }

  /** Cytowanie musi wskazywać osobę albo zdarzenie; drzewo bierzemy z nich. */
  private async resolveTarget(
    individualId: string | null | undefined,
    eventId: string | null | undefined,
  ): Promise<{ individualId: string | null; eventId: string | null; treeId: string }> {
    if (eventId) {
      const e = await this.eventRepo.findOne({ where: { id: eventId } });
      if (!e) throw new NotFoundException('Nie ma takiego zdarzenia.');
      return { individualId: individualId ?? e.individualId ?? null, eventId, treeId: e.treeId };
    }
    if (individualId) {
      const i = await this.indiRepo.findOne({ where: { id: individualId } });
      if (!i) throw new NotFoundException('Nie ma takiej osoby.');
      return { individualId, eventId: null, treeId: i.treeId };
    }
    throw new BadRequestException('Cytowanie musi dotyczyć osoby albo zdarzenia.');
  }

  private async applyCitation(c: Citation, input: CitationInput): Promise<void> {
    if (input.page !== undefined) c.page = clean(input.page);
    if (input.text !== undefined) c.text = clean(input.text);
    if (input.url !== undefined) c.url = clean(input.url);
    if (input.quality !== undefined) {
      c.quality = input.quality === null ? null : Math.min(3, Math.max(0, Math.round(Number(input.quality))));
    }
    if (input.mediaId !== undefined) {
      if (input.mediaId && !(await this.mediaRepo.findOne({ where: { id: input.mediaId }, select: ['id'] }))) {
        throw new NotFoundException('Nie ma takiego zdjęcia.');
      }
      c.mediaId = input.mediaId || null;
    }
  }

  /* ------------------------------------ DTO ------------------------------------ */

  private sourceDto(s: Source): SourceDto {
    return {
      id: s.id,
      xref: s.xref,
      title: s.title,
      author: s.author,
      text: s.text,
      type: (s.type as SourceType | null) ?? null,
      repository: s.repository,
      callNumber: s.callNumber,
      url: s.url,
    };
  }

  /** DTO wsadowo: źródła, zdarzenia, osoby i skany jednym zapytaniem na rodzaj. */
  private async citationDtos(cits: Citation[]): Promise<CitationDto[]> {
    if (!cits.length) return [];
    const uniq = (xs: Array<string | null>) => [...new Set(xs.filter((x): x is string => !!x))];
    const sources = await this.sourceRepo.find({ where: { id: In(uniq(cits.map((c) => c.sourceId))) } });
    const events = await this.eventRepo.find({ where: { id: In(uniq(cits.map((c) => c.eventId))) } });
    const media = await this.mediaRepo.find({ where: { id: In(uniq(cits.map((c) => c.mediaId))) } });
    const personIds = uniq([...cits.map((c) => c.individualId), ...events.map((e) => e.individualId)]);
    const people = await this.indiRepo.find({ where: { id: In(personIds) }, select: ['id', 'primaryName'] });
    const srcById = new Map(sources.map((s) => [s.id, s]));
    const evById = new Map(events.map((e) => [e.id, e]));
    const mediaById = new Map(media.map((m) => [m.id, m]));
    const nameById = new Map(people.map((p) => [p.id, p.primaryName]));
    return cits.flatMap((c) => {
      const s = srcById.get(c.sourceId);
      if (!s) return [];
      const e = c.eventId ? evById.get(c.eventId) : undefined;
      const pid = c.individualId ?? e?.individualId ?? null;
      const m = c.mediaId ? mediaById.get(c.mediaId) : undefined;
      return [
        {
          id: c.id,
          source: this.sourceDto(s),
          individualId: c.individualId,
          person: pid ? { id: pid, name: nameById.get(pid) ?? '…' } : null,
          eventId: c.eventId,
          event: e ? { type: e.type, date: e.date?.raw ?? null, partnershipId: e.partnershipId ?? null } : null,
          page: c.page,
          text: c.text,
          url: c.url,
          mediaId: c.mediaId,
          mediaUrl: m ? this.media.presign(m.storageKey ?? m.filename) : null,
          quality: c.quality,
        },
      ];
    });
  }

  private async mustSource(id: string): Promise<Source> {
    const s = await this.sourceRepo.findOne({ where: { id } });
    if (!s) throw new NotFoundException('Nie ma takiego źródła.');
    return s;
  }
}
