import { randomUUID } from 'node:crypto';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type {
  Award,
  AwardDto,
  Bundle,
  BundlePayload,
  EventDto,
  EventParticipantDto,
  GedcomDateValue,
  IndividualDto,
  MarriageDto,
  MediaDto,
  MediaTagDto,
  PersonCard,
  PlaceDto,
  Locale,
  Sex,
  SpouseRelation,
  Union,
} from '@rodno/shared';
import {
  alternateNames,
  formatPersonName,
  gedcomDateCovers,
  gedcomDatesCompatible,
  gedcomDateSortKey,
  gedcomDateYear,
  gedcomYearLabel,
  isCoupleEventType,
  isRedundantCoupleEvent,
  parseGedcomDate,
} from '@rodno/shared';
import {
  Event,
  EventParticipant,
  Individual,
  Media,
  MediaTag,
  ParentChild,
  Partnership,
  Place,
  User,
} from '../database/entities';
import { MediaService } from '../media/media.service';

/** Body edycji osoby (pola opcjonalne, aktualizujemy tylko podane). */
export interface UpdateIndividualInput {
  names?: Individual['names'];
  sex?: Sex;
  bio?: string | null;
  /** Osoba-hipoteza: tekst uzasadnienia; pusty lub null = osoba potwierdzona. */
  hypothesis?: string | null;
  linkedinUrl?: string | null;
  xUrl?: string | null;
  facebookUrl?: string | null;
  instagramUrl?: string | null;
  emails?: string[];
}

/** Body utworzenia/edycji zdarzenia osi czasu. */
export interface EventInput {
  type?: string;
  date?: GedcomDateValue | null;
  dateRaw?: string | null;
  placeName?: string | null;
  value?: string | null;
  /** Para dla zdarzenia pary (ślub, rozwód), gdy osoba ma kilka związków; przy jednym związku dobierana sama. */
  partnershipId?: string | null;
  participants?: Array<{
    individualId?: string | null;
    name?: string | null;
    role?: EventParticipantDto['role'];
    sortOrder?: number;
  }>;
}

export interface UploadedFile {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
}

@Injectable()
export class IndividualsService {
  constructor(
    @InjectRepository(Individual) private readonly indiRepo: Repository<Individual>,
    @InjectRepository(ParentChild) private readonly pcRepo: Repository<ParentChild>,
    @InjectRepository(Partnership) private readonly partnerRepo: Repository<Partnership>,
    @InjectRepository(Event) private readonly eventRepo: Repository<Event>,
    @InjectRepository(EventParticipant)
    private readonly participantRepo: Repository<EventParticipant>,
    @InjectRepository(Media) private readonly mediaRepo: Repository<Media>,
    @InjectRepository(MediaTag) private readonly tagRepo: Repository<MediaTag>,
    @InjectRepository(Place) private readonly placeRepo: Repository<Place>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    private readonly media: MediaService,
  ) {}

  /* ------------------------------- kafelek/bundle ------------------------------- */

  toCard(indi: Individual, locale: Locale = 'pl'): PersonCard {
    return {
      id: indi.id,
      xref: indi.xref,
      name: indi.primaryName,
      displayName: formatPersonName(indi.names, locale),
      altNames: alternateNames(indi.names),
      sex: indi.sex,
      birth: indi.birthYear != null ? String(indi.birthYear) : null,
      death: indi.deathYear != null ? String(indi.deathYear) : null,
      // Lifespan liczony pod język widza (słowo „zmarły"/„deceased"/„verstorben").
      lifespan: this.buildLifespan(indi, locale),
      birthplace: indi.birthPlaceTown,
      birthplaceFull: indi.birthPlaceFull,
      photoUrl: this.media.presign(indi.photoUrl),
      linkedinUrl: indi.linkedinUrl,
      facebookUrl: indi.facebookUrl,
      awards: this.awardDtos(indi.awards),
      deceased: indi.deceased,
      hasParents: indi.hasParents,
      childCount: indi.childCount,
      isLiving: indi.isLiving,
      hasAccount: false, // uzupełniane wsadowo w decorateCards (jedno zapytanie na payload)
      docPhotoUrl: null, // j.w.: skan aktu / zdjęcie z galerii, gdy brak avatara
      hypothesis: indi.hypothesis ?? null,
    };
  }

  /** Odznaczenia do wyświetlenia: klucz obrazka w MinIO zamieniony na podpisany URL. */
  private awardDtos(awards: Award[] | null | undefined): AwardDto[] {
    return (awards ?? []).map((a) => ({
      name: a.name,
      date: a.date ?? null,
      note: a.note ?? null,
      imageUrl: this.media.presign(a.imageKey),
    }));
  }

  /** Zbiera wszystkie karty z bundla (self, rodzice, małżonek, dzieci, rodzeństwo, unie). */
  private bundleCards(b: Bundle): PersonCard[] {
    const cards: PersonCard[] = [b.self];
    if (b.father) cards.push(b.father);
    if (b.mother) cards.push(b.mother);
    if (b.spouse) cards.push(b.spouse);
    cards.push(...b.children);
    if (b.siblings) cards.push(...b.siblings);
    for (const u of b.unions) {
      if (u.spouse) cards.push(u.spouse);
      cards.push(...u.children);
    }
    return cards;
  }

  /** Uzupełnia na kartach pola liczone wsadowo dla całego payloadu: konto w aplikacji i zastępczy avatar ze skanu. */
  private async decorateCards(cards: PersonCard[]): Promise<void> {
    await this.markAccounts(cards);
    const noPhoto = cards.filter((c) => !c.photoUrl);
    const keys = await this.firstMediaKeys(noPhoto.map((c) => c.id));
    for (const c of noPhoto) c.docPhotoUrl = this.media.presign(keys.get(c.id));
  }

  /** Pierwsze zdjęcie z galerii (własne, potem to, na którym osoba jest oznaczona) dla każdej z osób: klucz MinIO, maks. trzy zapytania. Służy za zastępczy avatar, gdy osoba nie ma zdjęcia, np. skan aktu. */
  private async firstMediaKeys(ids: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const unique = [...new Set(ids)];
    if (!unique.length) return out;
    const own = await this.mediaRepo.find({
      where: { individualId: In(unique), isAvatar: false },
      select: ['id', 'individualId', 'storageKey'],
      order: { sortOrder: 'ASC', createdAt: 'ASC' },
    });
    for (const m of own) if (m.individualId && m.storageKey && !out.has(m.individualId)) out.set(m.individualId, m.storageKey);
    const rest = unique.filter((id) => !out.has(id));
    if (!rest.length) return out;
    const tags = await this.tagRepo.find({ where: { individualId: In(rest) }, select: ['mediaId', 'individualId'] });
    if (!tags.length) return out;
    const media = await this.mediaRepo.find({
      where: { id: In([...new Set(tags.map((t) => t.mediaId))]), isAvatar: false },
      select: ['id', 'storageKey', 'createdAt'],
      order: { createdAt: 'ASC' },
    });
    const keyById = new Map(media.filter((m) => m.storageKey).map((m) => [m.id, m.storageKey as string]));
    for (const t of tags) {
      const key = keyById.get(t.mediaId);
      if (t.individualId && key && !out.has(t.individualId)) out.set(t.individualId, key);
    }
    return out;
  }

  /** Ustawia hasAccount na kartach: JEDNO zapytanie o aktywne konta dla podanych osób. */
  private async markAccounts(cards: PersonCard[]): Promise<void> {
    const ids = [...new Set(cards.map((c) => c.id))];
    if (!ids.length) return;
    const holders = await this.userRepo.find({
      where: { individualId: In(ids), isActive: true },
      select: ['individualId'],
    });
    const set = new Set(holders.map((h) => h.individualId));
    for (const c of cards) if (set.has(c.id)) c.hasAccount = true;
  }

  private async loadIndi(id: string | null): Promise<Individual | null> {
    if (!id) return null;
    return this.indiRepo.findOne({ where: { id } });
  }

  private async loadOrdered(ids: string[]): Promise<Individual[]> {
    if (ids.length === 0) return [];
    const rows = await this.indiRepo.find({ where: { id: In(ids) } });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids
      .map((id) => byId.get(id))
      .filter((x): x is Individual => x !== undefined);
  }

  /** Rozdziela krawędzie-rodziców osoby na ojca/matkę (rola, z fallbackiem dla 'parent'). */
  private async resolveParents(
    childId: string,
  ): Promise<{ fatherId: string | null; motherId: string | null }> {
    const edges = await this.pcRepo.find({ where: { childId } });
    let fatherId = edges.find((e) => e.parentRole === 'father')?.parentId ?? null;
    let motherId = edges.find((e) => e.parentRole === 'mother')?.parentId ?? null;
    // Rola 'parent' (nieokreślona) → wypełnij wolny slot.
    for (const e of edges.filter((e) => e.parentRole === 'parent')) {
      if (!fatherId) fatherId = e.parentId;
      else if (!motherId && e.parentId !== fatherId) motherId = e.parentId;
    }
    return { fatherId, motherId };
  }

  /**
   * Buduje bundle osoby z modelu KRAWĘDZIOWEGO (parent_child + partnerships): rodzice z krawędzi childId=indi; związki = partnerstwa ∪ współrodzice wyprowadzeni z dzieci; rodzeństwo = pełne (wspólni rodzice). Kontrakt `unions` jak dotąd.
   */
  private async buildBundle(
    indi: Individual,
    withSiblings: boolean,
    locale: Locale = 'pl',
  ): Promise<{
    bundle: Bundle;
    father: Individual | null;
    mother: Individual | null;
    spouse: Individual | null;
    childEnts: Individual[];
    siblingEnts: Individual[];
  }> {
    // --- rodzice ---
    const { fatherId, motherId } = await this.resolveParents(indi.id);
    const father = await this.loadIndi(fatherId);
    const mother = await this.loadIndi(motherId);

    // --- rodzeństwo pełne (te same krawędzie rodziców) ---
    let siblingEnts: Individual[] = [];
    if (withSiblings && (fatherId || motherId)) {
      const primaryId = fatherId ?? motherId!;
      const otherId = fatherId ? motherId : null;
      const primEdges = await this.pcRepo.find({
        where: { parentId: primaryId },
        order: { sortOrder: 'ASC' },
      });
      let sibIds = primEdges.map((e) => e.childId).filter((cid) => cid !== indi.id);
      if (otherId) {
        const otherEdges = await this.pcRepo.find({ where: { parentId: otherId } });
        const otherSet = new Set(otherEdges.map((e) => e.childId));
        sibIds = sibIds.filter((cid) => otherSet.has(cid)); // pełne rodzeństwo
      }
      siblingEnts = await this.loadOrdered(sibIds);
    }

    // --- dzieci indi + współrodzic każdego dziecka ---
    const childEdges = await this.pcRepo.find({
      where: { parentId: indi.id },
      order: { sortOrder: 'ASC' },
    });
    const childIds = childEdges.map((e) => e.childId);
    const coParentByChild = new Map<string, string | null>();
    if (childIds.length) {
      const allEdges = await this.pcRepo.find({ where: { childId: In(childIds) } });
      const parentsByChild = new Map<string, string[]>();
      for (const e of allEdges) {
        const arr = parentsByChild.get(e.childId) ?? [];
        arr.push(e.parentId);
        parentsByChild.set(e.childId, arr);
      }
      for (const cid of childIds) {
        const co = (parentsByChild.get(cid) ?? []).find((p) => p !== indi.id) ?? null;
        coParentByChild.set(cid, co);
      }
    }
    const childrenByCoParent = new Map<string | null, string[]>();
    for (const cid of childIds) {
      const co = coParentByChild.get(cid) ?? null;
      const arr = childrenByCoParent.get(co) ?? [];
      arr.push(cid);
      childrenByCoParent.set(co, arr);
    }

    // --- partnerstwa (kolejność związków + typ) ---
    const partnerships = await this.partnerRepo.find({
      where: [{ partnerAId: indi.id }, { partnerBId: indi.id }],
      order: { sortOrder: 'ASC', createdAt: 'ASC' },
    });
    const relBySpouse = new Map<string, SpouseRelation>();
    const unionSpouseIds: (string | null)[] = [];
    for (const p of partnerships) {
      const sid = p.partnerAId === indi.id ? p.partnerBId : p.partnerAId;
      if (sid && !unionSpouseIds.includes(sid)) {
        unionSpouseIds.push(sid);
        relBySpouse.set(sid, p.type);
      }
    }
    // współrodzice z dzieci, których nie objęło partnerstwo
    for (const co of childrenByCoParent.keys()) {
      if (co !== null && !unionSpouseIds.includes(co)) unionSpouseIds.push(co);
    }
    if (childrenByCoParent.has(null)) unionSpouseIds.push(null); // dzieci bez 2. rodzica

    // --- załaduj osoby i zbuduj unie ---
    const childById = new Map(
      (await this.loadOrdered(childIds)).map((c) => [c.id, c]),
    );
    const spouseById = new Map(
      (await this.loadOrdered(
        unionSpouseIds.filter((x): x is string => !!x),
      )).map((s) => [s.id, s]),
    );

    const unions: Union[] = [];
    const childEnts: Individual[] = [];
    const seenChild = new Set<string>();
    let spouse: Individual | null = null;
    for (let i = 0; i < unionSpouseIds.length; i++) {
      const sid = unionSpouseIds[i];
      const sp = sid ? spouseById.get(sid) ?? null : null;
      if (i === 0) spouse = sp;
      const kidEnts = (childrenByCoParent.get(sid) ?? [])
        .map((id) => childById.get(id))
        .filter((x): x is Individual => !!x);
      for (const c of kidEnts) {
        if (!seenChild.has(c.id)) {
          seenChild.add(c.id);
          childEnts.push(c);
        }
      }
      unions.push({
        spouse: sp ? this.toCard(sp, locale) : null,
        // współrodzic bez zapisanego związku: domyślnie małżeństwo (konwencja GEDCOM, brak daty ślubu nie znaczy braku ślubu)
        relation: sp ? relBySpouse.get(sp.id) ?? 'married' : null,
        children: kidEnts.map((c) => this.toCard(c, locale)),
      });
    }
    const spouseRelation: SpouseRelation | null = unions[0]?.relation ?? null;

    const bundle: Bundle = {
      self: this.toCard(indi, locale),
      father: father ? this.toCard(father, locale) : null,
      mother: mother ? this.toCard(mother, locale) : null,
      spouse: spouse ? this.toCard(spouse, locale) : null,
      spouseRelation,
      children: unions[0]?.children ?? [],
      unions,
    };
    if (withSiblings) {
      bundle.siblings = siblingEnts.map((s) => this.toCard(s, locale));
    }

    return { bundle, father, mother, spouse, childEnts, siblingEnts };
  }

  async getBundle(id: string, locale: Locale = 'pl'): Promise<Bundle> {
    const indi = await this.indiRepo.findOne({ where: { id } });
    if (!indi) throw new NotFoundException(`Osoba ${id} nie istnieje`);
    const { bundle } = await this.buildBundle(indi, true, locale);
    await this.decorateCards(this.bundleCards(bundle));
    return bundle;
  }

  /** Głęboki payload startowy: focal + `up` pokoleń przodków + `down` potomków (+ rodzeństwo focal-a). */
  async getPayload(id: string, up: number, down: number, locale: Locale = 'pl'): Promise<BundlePayload> {
    const focal = await this.indiRepo.findOne({ where: { id } });
    if (!focal) throw new NotFoundException(`Osoba ${id} nie istnieje`);

    const map = new Map<string, Bundle>();
    const collect = async (
      indi: Individual,
      upLeft: number,
      downLeft: number,
      withSiblings: boolean,
    ): Promise<void> => {
      if (map.has(indi.id)) return;
      const built = await this.buildBundle(indi, withSiblings, locale);
      map.set(indi.id, built.bundle);

      if (upLeft > 0) {
        if (built.father) await collect(built.father, upLeft - 1, 0, false);
        if (built.mother) await collect(built.mother, upLeft - 1, 0, false);
      }
      if (downLeft > 0) {
        for (const child of built.childEnts) {
          await collect(child, 0, downLeft - 1, false);
        }
      }
      if (withSiblings) {
        // Rodzeństwo rozwinięte w dół na 2 pokolenia: dzieci rodzeństwa + ich dzieci (z małżonkami, bo bundle każdej osoby niesie kartę małżonka).
        for (const sib of built.siblingEnts) {
          await collect(sib, 0, 2, false);
        }
      }
    };

    await collect(focal, up, down, true);

    // Wujowie/ciotki: rodzeństwo OBOJGA rodziców + ich małżonkowie + dzieci (kuzyni) + małżonkowie i dzieci kuzynów. Dzięki temu front może pokazać potomków dziadków.
    const focalBuilt = await this.buildBundle(focal, true, locale);
    for (const parent of [focalBuilt.father, focalBuilt.mother]) {
      if (!parent) continue;
      const pb = await this.buildBundle(parent, true, locale);
      map.set(parent.id, pb.bundle); // bundle rodzica z rodzeństwem (= wujowie/ciotki)
      for (const uncle of pb.siblingEnts) {
        await collect(uncle, 0, 2, false);
      }
    }

    const allCards: PersonCard[] = [];
    for (const bundle of map.values()) allCards.push(...this.bundleCards(bundle));
    await this.decorateCards(allCards);

    return { focal: focal.id, bundles: [...map.values()] };
  }

  /* --------------------------------- detal/list --------------------------------- */

  private placeDto(p: Place): PlaceDto {
    return {
      id: p.id,
      name: p.name,
      town: p.town,
      type: p.type,
      parentId: p.parentId,
      lat: p.lat,
      lng: p.lng,
      countryCode: p.countryCode,
    };
  }

  async getIndividual(id: string, locale: Locale = 'pl'): Promise<IndividualDto> {
    const indi = await this.indiRepo.findOne({ where: { id } });
    if (!indi) throw new NotFoundException(`Osoba ${id} nie istnieje`);

    // Zdarzenia osoby + zdarzenia jej partnerstw (ślub/rozwód są wspólne dla pary).
    const partnerships = await this.partnerRepo.find({
      where: [{ partnerAId: id }, { partnerBId: id }],
    });
    const partnershipIds = partnerships.map((p) => p.id);
    const events = await this.eventRepo.find({
      where: partnershipIds.length
        ? [{ individualId: id }, { partnershipId: In(partnershipIds) }]
        : { individualId: id },
      order: { sortKey: 'ASC', createdAt: 'ASC' },
    });

    const placeIds = [
      ...new Set(events.map((e) => e.placeId).filter((x): x is string => !!x)),
    ];
    const places = placeIds.length
      ? await this.placeRepo.find({ where: { id: In(placeIds) } })
      : [];
    const placeById = new Map(places.map((p) => [p.id, p]));

    // uczestnicy (chrzestni/świadkowie) pogrupowani po zdarzeniu
    const eventIds = events.map((e) => e.id);
    const participants = eventIds.length
      ? await this.participantRepo.find({
          where: { eventId: In(eventIds) },
          order: { sortOrder: 'ASC', createdAt: 'ASC' },
        })
      : [];
    const partByEvent = new Map<string, EventParticipantDto[]>();
    for (const p of participants) {
      const arr = partByEvent.get(p.eventId) ?? [];
      arr.push({
        id: p.id,
        individualId: p.individualId,
        name: p.name,
        role: p.role,
        sortOrder: p.sortOrder,
      });
      partByEvent.set(p.eventId, arr);
    }

    const toEventDto = (e: Event): EventDto => {
      const place = e.placeId ? placeById.get(e.placeId) : undefined;
      return {
        id: e.id,
        ownerType: e.ownerType,
        type: e.type,
        date: e.date,
        place: place
          ? this.placeDto(place)
          : e.placeName
            ? { id: '', name: e.placeName, town: e.placeName.split(',')[0]?.trim() ?? null, type: null, parentId: null, lat: null, lng: null, countryCode: null }
            : null,
        value: e.value,
        participants: partByEvent.get(e.id) ?? [],
        partnershipId: e.partnershipId ?? null,
      };
    };

    // Zdarzenie pary zapisane na samej osobie (stary zapis albo import), które para ma już u siebie, nie dubluje się na osi czasu.
    const allEventDtos = events.map(toEventDto);
    const pairEventDtos = allEventDtos.filter((e) => e.partnershipId);
    const eventDtos = allEventDtos.filter((e) => !isRedundantCoupleEvent(e, pairEventDtos));
    const birth = eventDtos.find((e) => e.type === 'BIRT') ?? null;
    const death = eventDtos.find((e) => e.type === 'DEAT') ?? null;

    const media: MediaDto[] = [];
    if (indi.photoMediaId) {
      const m = await this.mediaRepo.findOne({ where: { id: indi.photoMediaId } });
      if (m) media.push(await this.toMediaDto(m));
    }

    // małżeństwa (ekran „Dane"): partner + MARR event (data/miejsce) + zdjęcie ślubu
    const marriages = await this.buildMarriages(id, partnerships, events, locale);

    // czy osoba ma aktywne konto → można do niej napisać na czacie
    const accountCount = await this.userRepo.count({
      where: { individualId: id, isActive: true },
    });

    return {
      id: indi.id,
      treeId: indi.treeId,
      xref: indi.xref,
      sex: indi.sex,
      names: indi.names,
      primaryName: indi.primaryName,
      isLiving: indi.isLiving,
      hasAccount: accountCount > 0,
      birth,
      death,
      events: eventDtos,
      media,
      photoUrl: this.media.presign(indi.photoUrl),
      docPhotoUrl: indi.photoUrl ? null : this.media.presign((await this.firstMediaKeys([id])).get(id)),
      bio: indi.bio ?? null,
      hypothesis: indi.hypothesis ?? null,
      linkedinUrl: indi.linkedinUrl,
      xUrl: indi.xUrl,
      facebookUrl: indi.facebookUrl,
      instagramUrl: indi.instagramUrl,
      emails: indi.emails ?? [],
      experience: indi.experience ?? [],
      links: indi.links ?? [],
      awards: this.awardDtos(indi.awards),
      marriages,
    };
  }

  /** Buduje listę małżeństw osoby (partner + MARR + zdjęcie ślubu). */
  private async buildMarriages(
    ownerId: string,
    partnerships: Partnership[],
    events: Event[],
    locale: Locale = 'pl',
  ): Promise<MarriageDto[]> {
    if (!partnerships.length) return [];
    const spouseIds = partnerships
      .map((p) => (p.partnerAId === ownerId ? p.partnerBId : p.partnerAId))
      .filter((x): x is string => !!x);
    const spouses = spouseIds.length
      ? await this.indiRepo.find({ where: { id: In(spouseIds) } })
      : [];
    const spouseById = new Map(spouses.map((s) => [s.id, s]));

    const partnershipIds = partnerships.map((p) => p.id);
    const photos = partnershipIds.length
      ? await this.mediaRepo.find({ where: { partnershipId: In(partnershipIds) } })
      : [];
    const photoByPartnership = new Map(photos.map((m) => [m.partnershipId as string, m]));

    return partnerships.map((p) => {
      const spouseId = p.partnerAId === ownerId ? p.partnerBId : p.partnerAId;
      const spouse = spouseId ? spouseById.get(spouseId) ?? null : null;
      const marr = events.find((e) => e.partnershipId === p.id && e.type === 'MARR');
      const photo = photoByPartnership.get(p.id);
      return {
        partnershipId: p.id,
        spouseId: spouse?.id ?? null,
        spouseName: spouse ? formatPersonName(spouse.names, locale) : null,
        type: p.type,
        date: marr?.date ?? null,
        placeName: marr?.placeName ?? null,
        photoUrl: photo ? this.media.presign(photo.storageKey) : null,
      };
    });
  }

  /* ----------------------------------- media DTO ----------------------------------- */

  private async toMediaDto(m: Media): Promise<MediaDto> {
    const tags = await this.tagRepo.find({ where: { mediaId: m.id } });
    return {
      id: m.id,
      title: m.title,
      filename: m.filename,
      format: m.format,
      url: this.media.presign(m.storageKey ?? m.filename),
      downloadUrl: this.media.presignDownload(m.originalKey ?? m.storageKey, this.downloadName(m)),
      caption: m.caption,
      transcription: m.transcription ?? null,
      takenDate: m.takenDate,
      width: m.width,
      height: m.height,
      sortOrder: m.sortOrder,
      isAvatar: m.isAvatar,
      ownerId: m.individualId ?? null,
      tags: tags.map(
        (t): MediaTagDto => ({
          id: t.id,
          mediaId: t.mediaId,
          individualId: t.individualId,
          name: t.name,
          x: t.x,
          y: t.y,
          w: t.w,
          h: t.h,
        }),
      ),
    };
  }

  /** Nazwa pliku do pobrania: tytuł z uploadu, a gdy brak, id + rozszerzenie klucza. */
  private downloadName(m: Media): string {
    const key = m.originalKey ?? m.storageKey ?? '';
    const ext = key.includes('.') ? key.slice(key.lastIndexOf('.')) : '';
    return m.title?.trim() || `${m.id}${ext}`;
  }

  /* ------------------------------------ zapis: osoba ------------------------------------ */

  async updateIndividual(id: string, input: UpdateIndividualInput): Promise<IndividualDto> {
    const indi = await this.indiRepo.findOne({ where: { id } });
    if (!indi) throw new NotFoundException(`Osoba ${id} nie istnieje`);

    if (input.names !== undefined) {
      indi.names = input.names;
      indi.primaryName = input.names[0]?.full?.trim() || indi.primaryName;
    }
    if (input.sex !== undefined) indi.sex = input.sex;
    if (input.bio !== undefined) indi.bio = input.bio;
    if (input.hypothesis !== undefined) indi.hypothesis = input.hypothesis?.trim() || null;
    if (input.linkedinUrl !== undefined) indi.linkedinUrl = input.linkedinUrl;
    if (input.xUrl !== undefined) indi.xUrl = input.xUrl;
    if (input.facebookUrl !== undefined) indi.facebookUrl = input.facebookUrl;
    if (input.instagramUrl !== undefined) indi.instagramUrl = input.instagramUrl;
    if (input.emails !== undefined) indi.emails = input.emails;

    // płeć zmienia słowo w lifespanie
    indi.lifespan = this.buildLifespan(indi);

    await this.indiRepo.save(indi);
    return this.getIndividual(id);
  }

  /* ------------------------------------ zapis: avatar ------------------------------------ */

  async uploadAvatar(id: string, file: UploadedFile): Promise<IndividualDto> {
    const indi = await this.indiRepo.findOne({ where: { id } });
    if (!indi) throw new NotFoundException(`Osoba ${id} nie istnieje`);

    const prevId = indi.photoMediaId;
    const key = `avatars/${randomUUID()}.${this.extFromMime(file.mimetype)}`;
    await this.media.putObject(key, file.buffer, file.mimetype);

    const m = this.mediaRepo.create({
      treeId: indi.treeId,
      individualId: indi.id,
      storageKey: key,
      mimeType: file.mimetype,
      title: file.originalname ?? null,
      isAvatar: true,
      sortOrder: 0,
    });
    await this.mediaRepo.save(m);

    indi.photoMediaId = m.id;
    indi.photoUrl = key;
    await this.indiRepo.save(indi);

    // usuń wpis poprzedniego avatara (tylko jeśli był wgrany przez UI); plik zostaje w MinIO, żeby historia zmian mogła go przywrócić
    if (prevId && prevId !== m.id) {
      const prev = await this.mediaRepo.findOne({ where: { id: prevId } });
      if (prev?.isAvatar && prev.storageKey) {
        await this.mediaRepo.delete(prev.id);
      }
    }
    return this.getIndividual(id);
  }

  /* ------------------------------------ zapis: galeria ------------------------------------ */

  /** Galeria: zdjęcia osoby (ręczna kolejność), a za nimi cudze zdjęcia, na których jest oznaczona. */
  async listGallery(id: string): Promise<MediaDto[]> {
    const own = await this.mediaRepo.find({
      where: { individualId: id, isAvatar: false },
      order: { sortOrder: 'ASC', createdAt: 'ASC' },
    });
    const ownIds = new Set(own.map((m) => m.id));
    const tagged = await this.tagRepo.find({ where: { individualId: id } });
    const taggedIds = [...new Set(tagged.map((t) => t.mediaId))].filter((mid) => !ownIds.has(mid));
    const foreign = taggedIds.length
      ? await this.mediaRepo.find({ where: { id: In(taggedIds), isAvatar: false }, order: { createdAt: 'ASC' } })
      : [];
    return Promise.all([...own, ...foreign].map((m) => this.toMediaDto(m)));
  }

  async uploadMedia(id: string, files: UploadedFile[]): Promise<MediaDto[]> {
    const indi = await this.indiRepo.findOne({ where: { id } });
    if (!indi) throw new NotFoundException(`Osoba ${id} nie istnieje`);

    const maxRow = await this.mediaRepo.findOne({
      where: { individualId: id, isAvatar: false },
      order: { sortOrder: 'DESC' },
    });
    let order = (maxRow?.sortOrder ?? -1) + 1;

    const created: Media[] = [];
    for (const file of files) {
      const key = `gallery/${randomUUID()}.${this.extFromMime(file.mimetype)}`;
      await this.media.putObject(key, file.buffer, file.mimetype);
      const m = this.mediaRepo.create({
        treeId: indi.treeId,
        individualId: indi.id,
        storageKey: key,
        mimeType: file.mimetype,
        title: file.originalname ?? null,
        isAvatar: false,
        sortOrder: order++,
      });
      created.push(await this.mediaRepo.save(m));
    }
    return Promise.all(created.map((m) => this.toMediaDto(m)));
  }

  async patchMedia(
    mediaId: string,
    input: { title?: string | null; caption?: string | null; transcription?: string | null; takenDate?: GedcomDateValue | string | null },
  ): Promise<MediaDto> {
    const m = await this.mediaRepo.findOne({ where: { id: mediaId } });
    if (!m) throw new NotFoundException(`Media ${mediaId} nie istnieje`);
    if (input.title !== undefined) m.title = input.title;
    if (input.caption !== undefined) m.caption = input.caption;
    if (input.transcription !== undefined) m.transcription = input.transcription;
    if (input.takenDate !== undefined) {
      m.takenDate =
        typeof input.takenDate === 'string'
          ? parseGedcomDate(input.takenDate)
          : input.takenDate;
    }
    await this.mediaRepo.save(m);
    return this.toMediaDto(m);
  }

  async reorderMedia(individualId: string, ids: string[]): Promise<void> {
    for (let i = 0; i < ids.length; i++) {
      await this.mediaRepo.update(
        { id: ids[i], individualId, isAvatar: false },
        { sortOrder: i },
      );
    }
  }

  async deleteMedia(mediaId: string): Promise<void> {
    const m = await this.mediaRepo.findOne({ where: { id: mediaId } });
    if (!m) throw new NotFoundException(`Media ${mediaId} nie istnieje`);
    // Plik zostaje w MinIO: usunięcie da się cofnąć z historii zmian.
    await this.tagRepo.delete({ mediaId });
    await this.mediaRepo.delete(mediaId);
  }

  async putMediaTags(mediaId: string, tags: Array<Partial<MediaTagDto>>): Promise<MediaDto> {
    const m = await this.mediaRepo.findOne({ where: { id: mediaId } });
    if (!m) throw new NotFoundException(`Media ${mediaId} nie istnieje`);
    await this.tagRepo.delete({ mediaId });
    const rows = tags.map((t) =>
      this.tagRepo.create({
        treeId: m.treeId,
        mediaId,
        individualId: t.individualId ?? null,
        name: t.name ?? null,
        x: t.x ?? 0,
        y: t.y ?? 0,
        w: t.w ?? 0,
        h: t.h ?? 0,
      }),
    );
    if (rows.length) await this.tagRepo.save(rows);
    return this.toMediaDto(m);
  }

  /* ------------------------------------ zapis: małżeństwa ------------------------------------ */

  async addMarriage(
    ownerId: string,
    input: { spouseId: string; type?: string },
  ): Promise<IndividualDto> {
    const owner = await this.indiRepo.findOne({ where: { id: ownerId } });
    if (!owner) throw new NotFoundException(`Osoba ${ownerId} nie istnieje`);
    const maxRow = await this.partnerRepo.findOne({
      where: [{ partnerAId: ownerId }, { partnerBId: ownerId }],
      order: { sortOrder: 'DESC' },
    });
    const p = this.partnerRepo.create({
      treeId: owner.treeId,
      partnerAId: ownerId,
      partnerBId: input.spouseId,
      type: input.type === 'partner' ? 'partner' : 'married',
      sortOrder: (maxRow?.sortOrder ?? -1) + 1,
    });
    await this.partnerRepo.save(p);
    return this.getIndividual(ownerId);
  }

  async patchMarriage(
    ownerId: string,
    partnershipId: string,
    input: {
      spouseId?: string | null;
      type?: string;
      date?: GedcomDateValue | null;
      dateRaw?: string | null;
      placeName?: string | null;
    },
  ): Promise<IndividualDto> {
    const p = await this.partnerRepo.findOne({ where: { id: partnershipId } });
    if (!p) throw new NotFoundException(`Małżeństwo ${partnershipId} nie istnieje`);

    if (input.spouseId !== undefined) {
      // podmień małżonka po stronie przeciwnej do właściciela
      if (p.partnerAId === ownerId) p.partnerBId = input.spouseId;
      else p.partnerAId = input.spouseId;
    }
    if (input.type !== undefined) p.type = input.type === 'partner' ? 'partner' : 'married';
    await this.partnerRepo.save(p);

    // upsert zdarzenia MARR (data/miejsce) na parze
    if (input.date !== undefined || input.dateRaw !== undefined || input.placeName !== undefined) {
      const date =
        input.date !== undefined
          ? input.date
          : input.dateRaw
            ? parseGedcomDate(input.dateRaw)
            : null;
      let marr = await this.eventRepo.findOne({
        where: { partnershipId, type: 'MARR' },
      });
      if (!marr) {
        marr = this.eventRepo.create({
          treeId: p.treeId,
          ownerType: 'family',
          partnershipId,
          type: 'MARR',
        });
      }
      if (input.date !== undefined || input.dateRaw !== undefined) {
        marr.date = date;
        marr.sortKey = gedcomDateSortKey(date);
      }
      if (input.placeName !== undefined) marr.placeName = input.placeName;
      await this.eventRepo.save(marr);
    }
    return this.getIndividual(ownerId);
  }

  async deleteMarriage(ownerId: string, partnershipId: string): Promise<IndividualDto> {
    const p = await this.partnerRepo.findOne({ where: { id: partnershipId } });
    if (!p) throw new NotFoundException(`Małżeństwo ${partnershipId} nie istnieje`);
    // zdjęcie ślubu
    const photo = await this.mediaRepo.findOne({ where: { partnershipId } });
    if (photo) await this.mediaRepo.delete(photo.id);
    // zdarzenia pary + partnerstwo
    await this.eventRepo.delete({ partnershipId });
    await this.partnerRepo.delete(partnershipId);
    return this.getIndividual(ownerId);
  }

  async uploadMarriagePhoto(
    ownerId: string,
    partnershipId: string,
    file: UploadedFile,
  ): Promise<IndividualDto> {
    const p = await this.partnerRepo.findOne({ where: { id: partnershipId } });
    if (!p) throw new NotFoundException(`Małżeństwo ${partnershipId} nie istnieje`);
    const key = `marriages/${randomUUID()}.${this.extFromMime(file.mimetype)}`;
    await this.media.putObject(key, file.buffer, file.mimetype);
    // zastąp poprzednie zdjęcie ślubu
    const prev = await this.mediaRepo.findOne({ where: { partnershipId } });
    if (prev) {
      await this.mediaRepo.delete(prev.id);
    }
    const m = this.mediaRepo.create({
      treeId: p.treeId,
      partnershipId,
      storageKey: key,
      mimeType: file.mimetype,
      title: file.originalname ?? null,
    });
    await this.mediaRepo.save(m);
    return this.getIndividual(ownerId);
  }

  /* ------------------------------------ zapis: oś czasu ------------------------------------ */

  async addEvent(individualId: string, input: EventInput): Promise<EventDto> {
    const indi = await this.indiRepo.findOne({ where: { id: individualId } });
    if (!indi) throw new NotFoundException(`Osoba ${individualId} nie istnieje`);
    const type = (input.type ?? 'EVEN').toUpperCase();
    const date = this.resolveDate(input);

    // Zdarzenia pary (ślub, rozwód…) wiszą na partnerstwie, wspólnym dla obojga małżonków; na osobie zostają tylko, gdy nie ma ona związku w drzewie.
    const partnershipId = isCoupleEventType(type)
      ? await this.couplePartnershipFor(individualId, input.partnershipId)
      : null;
    if (partnershipId) {
      // para ma już to zdarzenie: uzupełniamy je zamiast dopisywać drugi ślub
      const same = await this.findSameCoupleEvent(partnershipId, type, date, input.placeName ?? null);
      if (same) return this.mergeIntoCoupleEvent(same, input, date);
    }

    const e = this.eventRepo.create({
      treeId: indi.treeId,
      ownerType: partnershipId ? 'family' : 'individual',
      individualId: partnershipId ? null : individualId,
      partnershipId,
      type,
      date,
      sortKey: gedcomDateSortKey(date),
      placeId: await this.placeIdForName(indi.treeId, input.placeName),
      placeName: input.placeName ?? null,
      value: input.value ?? null,
    });
    await this.eventRepo.save(e);
    await this.saveParticipants(e.id, indi.treeId, input.participants);
    if (!partnershipId) await this.resyncVitals(individualId);
    return this.getEventDto(e.id);
  }

  /** Para, do której trafia zdarzenie pary: wskazana (musi należeć do osoby), jedyny związek osoby albo null, gdy osoba nie ma związku w drzewie. Przy kilku związkach bez wskazania odmawiamy, żeby ślub nie trafił do przypadkowego małżeństwa. */
  private async couplePartnershipFor(individualId: string, requested?: string | null): Promise<string | null> {
    const partnerships = await this.partnerRepo.find({
      where: [{ partnerAId: individualId }, { partnerBId: individualId }],
    });
    if (requested) {
      if (!partnerships.some((p) => p.id === requested)) {
        throw new BadRequestException(`Małżeństwo ${requested} nie należy do osoby ${individualId}`);
      }
      return requested;
    }
    if (partnerships.length > 1) {
      throw new BadRequestException(
        'Osoba ma kilka związków: podaj partnershipId albo uzupełnij ślub w zakładce „Dane" przy właściwym małżeństwie',
      );
    }
    return partnerships[0]?.id ?? null;
  }

  /** Istniejące zdarzenie pary tego samego typu, które opisuje to samo: daty zgodne (jedna pusta albo jedna dokładniejsza) i to samo miejsce albo brak miejsca. Inna data lub inne miejsce to osobne zdarzenie (np. ślub cywilny i kościelny). */
  private async findSameCoupleEvent(
    partnershipId: string,
    type: string,
    date: GedcomDateValue | null,
    placeName: string | null,
  ): Promise<Event | null> {
    const existing = await this.eventRepo.find({
      where: { partnershipId, type },
      order: { createdAt: 'ASC' },
    });
    const norm = (s: string | null | undefined) => s?.trim().toLowerCase() || null;
    const place = norm(placeName);
    return (
      existing.find(
        (e) => gedcomDatesCompatible(e.date, date) && (!place || !norm(e.placeName) || norm(e.placeName) === place),
      ) ?? null
    );
  }

  /** Uzupełnia istniejące zdarzenie pary nowym wpisem: dokładniejsza data, brakujące miejsce i opis, nowi uczestnicy. */
  private async mergeIntoCoupleEvent(
    e: Event,
    input: EventInput,
    date: GedcomDateValue | null,
  ): Promise<EventDto> {
    if (!gedcomDateCovers(e.date, date)) {
      e.date = date;
      e.sortKey = gedcomDateSortKey(date);
    }
    if (!e.placeName?.trim() && input.placeName?.trim()) {
      e.placeName = input.placeName;
      e.placeId = await this.placeIdForName(e.treeId, input.placeName);
    }
    if (!e.value?.trim() && input.value?.trim()) e.value = input.value;
    await this.eventRepo.save(e);
    const known = await this.participantRepo.find({ where: { eventId: e.id } });
    const fresh = (input.participants ?? []).filter(
      (p) =>
        (p.individualId || p.name) &&
        !known.some((k) => (p.individualId ? k.individualId === p.individualId : !k.individualId && k.name === p.name)),
    );
    await this.saveParticipants(
      e.id,
      e.treeId,
      fresh.map((p, i) => ({ ...p, sortOrder: known.length + i })),
    );
    return this.getEventDto(e.id);
  }

  async patchEvent(eventId: string, input: EventInput): Promise<EventDto> {
    const e = await this.eventRepo.findOne({ where: { id: eventId } });
    if (!e) throw new NotFoundException(`Zdarzenie ${eventId} nie istnieje`);
    if (input.type !== undefined) e.type = input.type.toUpperCase();
    if (input.date !== undefined || input.dateRaw !== undefined) {
      e.date = this.resolveDate(input);
      e.sortKey = gedcomDateSortKey(e.date);
    }
    if (input.placeName !== undefined) {
      // nowa nazwa miejsca musi zastąpić też powiązanie z tabelą miejsc, bo widok pokazuje powiązane miejsce przed samą nazwą
      e.placeName = input.placeName;
      e.placeId = await this.placeIdForName(e.treeId, input.placeName);
    }
    if (input.value !== undefined) e.value = input.value;
    await this.eventRepo.save(e);
    if (input.participants !== undefined) {
      await this.participantRepo.delete({ eventId });
      await this.saveParticipants(eventId, e.treeId, input.participants);
    }
    if (e.individualId) await this.resyncVitals(e.individualId);
    return this.getEventDto(eventId);
  }

  async deleteEvent(eventId: string): Promise<void> {
    const e = await this.eventRepo.findOne({ where: { id: eventId } });
    if (!e) throw new NotFoundException(`Zdarzenie ${eventId} nie istnieje`);
    await this.participantRepo.delete({ eventId });
    await this.eventRepo.delete(eventId);
    if (e.individualId) await this.resyncVitals(e.individualId);
  }

  /** Miejsce z drzewa o dokładnie tej nazwie (bez względu na wielkość liter) albo null, gdy takiego nie ma: wtedy zdarzenie pokazuje samą wpisaną nazwę. */
  private async placeIdForName(treeId: string, name: string | null | undefined): Promise<string | null> {
    const n = name?.trim();
    if (!n) return null;
    const place = await this.placeRepo
      .createQueryBuilder('p')
      .where('p."treeId" = :treeId', { treeId })
      .andWhere('lower(p.name) = lower(:n)', { n })
      .getOne();
    return place?.id ?? null;
  }

  private resolveDate(input: EventInput): GedcomDateValue | null {
    if (input.date !== undefined && input.date !== null) return input.date;
    if (input.dateRaw) return parseGedcomDate(input.dateRaw);
    return null;
  }

  private async saveParticipants(
    eventId: string,
    treeId: string,
    participants: EventInput['participants'],
  ): Promise<void> {
    if (!participants?.length) return;
    const rows = participants.map((p, i) =>
      this.participantRepo.create({
        treeId,
        eventId,
        individualId: p.individualId ?? null,
        name: p.name ?? null,
        role: p.role ?? 'other',
        sortOrder: p.sortOrder ?? i,
      }),
    );
    await this.participantRepo.save(rows);
  }

  private async getEventDto(eventId: string): Promise<EventDto> {
    const e = await this.eventRepo.findOne({ where: { id: eventId } });
    if (!e) throw new NotFoundException(`Zdarzenie ${eventId} nie istnieje`);
    const parts = await this.participantRepo.find({
      where: { eventId },
      order: { sortOrder: 'ASC', createdAt: 'ASC' },
    });
    const place = e.placeId ? await this.placeRepo.findOne({ where: { id: e.placeId } }) : null;
    return {
      id: e.id,
      ownerType: e.ownerType,
      type: e.type,
      date: e.date,
      place: place
        ? this.placeDto(place)
        : e.placeName
          ? { id: '', name: e.placeName, town: e.placeName.split(',')[0]?.trim() ?? null, type: null, parentId: null, lat: null, lng: null, countryCode: null }
          : null,
      value: e.value,
      participants: parts.map((p) => ({
        id: p.id,
        individualId: p.individualId,
        name: p.name,
        role: p.role,
        sortOrder: p.sortOrder,
      })),
      partnershipId: e.partnershipId ?? null,
    };
  }

  /** Przelicza zdenormalizowane pola urodzenia/śmierci + lifespan/deceased/isLiving z events. */
  async resyncVitals(individualId: string): Promise<void> {
    const indi = await this.indiRepo.findOne({ where: { id: individualId } });
    if (!indi) return;
    const events = await this.eventRepo.find({ where: { individualId } });
    const birth = events.find((e) => e.type === 'BIRT') ?? null;
    const death = events.find((e) => e.type === 'DEAT') ?? null;

    indi.birthDate = birth?.date ?? null;
    indi.birthYear = gedcomDateYear(birth?.date);
    indi.birthPlaceId = birth?.placeId ?? null;
    indi.birthPlaceFull = birth?.placeName ?? null;
    indi.birthPlaceTown = birth?.placeId
      ? (await this.placeRepo.findOne({ where: { id: birth.placeId } }))?.town ?? null
      : birth?.placeName?.split(',')[0]?.trim() ?? null;

    indi.deathDate = death?.date ?? null;
    indi.deathYear = gedcomDateYear(death?.date);
    indi.deathPlaceId = death?.placeId ?? null;

    const hasDeath = death !== null;
    indi.deceased = this.guessDeceased(indi.birthYear, hasDeath);
    indi.isLiving = this.guessLiving(indi.birthYear, hasDeath);
    indi.lifespan = this.buildLifespan(indi);
    await this.indiRepo.save(indi);
  }

  /* --------------------------------- drobne helpery --------------------------------- */

  private extFromMime(mime: string): string {
    const map: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/jpg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'image/gif': 'gif',
      'image/avif': 'avif',
      'image/heic': 'heic',
    };
    return map[mime] ?? 'bin';
  }

  private guessDeceased(birthYear: number | null, hasDeathTag: boolean): boolean {
    if (hasDeathTag) return true;
    return birthYear !== null && new Date().getFullYear() - birthYear > 120;
  }

  private guessLiving(birthYear: number | null, hasDeathTag: boolean): boolean {
    if (hasDeathTag) return false;
    if (birthYear === null) return false;
    return new Date().getFullYear() - birthYear < 100;
  }

  /** Lata życia do kafelka, np. „1900 – 1969”, „ok. 1818 – zmarły”; rok szacowany dostaje „ok.”, a ograniczony „przed”/„po”. */
  private buildLifespan(
    indi: Pick<Individual, 'birthYear' | 'deathYear' | 'birthDate' | 'deathDate' | 'deceased' | 'sex'>,
    locale: Locale = 'pl',
  ): string | null {
    const b = gedcomYearLabel(indi.birthDate, locale) ?? (indi.birthYear != null ? String(indi.birthYear) : null);
    const d = gedcomYearLabel(indi.deathDate, locale) ?? (indi.deathYear != null ? String(indi.deathYear) : null);
    const word = this.deceasedWord(indi.sex, locale);
    if (b !== null && d !== null) return `${b} – ${d}`;
    if (d !== null) return `– ${d}`;
    if (b !== null) return indi.deceased ? `${b} – ${word}` : `${b}`;
    return indi.deceased ? word : null;
  }

  private deceasedWord(sex: string, locale: Locale): string {
    if (locale === 'en') return 'deceased';
    if (locale === 'de') return 'verstorben';
    return sex === 'F' ? 'zmarła' : sex === 'M' ? 'zmarły' : 'zmarły/a';
  }

  async list(
    treeId: string,
    search: string | undefined,
    limit: number,
    locale: Locale = 'pl',
  ): Promise<PersonCard[]> {
    const take = Math.min(Math.max(limit, 1), 200);
    const words = (search ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 8);
    if (!words.length) {
      const rows = await this.indiRepo.find({
        where: { treeId },
        order: { primaryName: 'ASC' },
        take,
      });
      const cards = rows.map((r) => this.toCard(r, locale));
      await this.decorateCards(cards);
      return cards;
    }
    // Każde słowo musi pasować do nazwiska głównego ALBO do któregoś wariantu w jsonb `names` (po ślubie, panieńskie, aka), w dowolnej kolejności: „Przemysław Szejna" znajdzie też „Szejna Przemysław".
    const qb = this.indiRepo.createQueryBuilder('i').where('i.treeId = :treeId', { treeId });
    words.forEach((word, idx) => {
      const p = `w${idx}`;
      qb.andWhere(
        `(i.primaryName ILIKE :${p} OR EXISTS (
          SELECT 1 FROM jsonb_array_elements(i.names) n
          WHERE n->>'full' ILIKE :${p} OR n->>'surname' ILIKE :${p} OR n->>'given' ILIKE :${p}
        ))`,
        { [p]: `%${word.replace(/[\\%_]/g, '\\$&')}%` },
      );
    });
    const rows = await qb.orderBy('i.primaryName', 'ASC').take(take).getMany();
    const cards = rows.map((r) => this.toCard(r, locale));
    await this.decorateCards(cards);
    return cards;
  }
}
