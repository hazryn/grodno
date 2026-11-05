import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type {
  CreatePersonInput,
  CreatePersonResult,
  DuplicatePairDto,
  DuplicateReason,
  Locale,
  MergeResultDto,
  PersonName,
  RelativeKind,
  Sex,
} from '@rodno/shared';
import { gedcomDateCovers, gedcomDatesCompatible } from '@rodno/shared';
import {
  Event,
  EventParticipant,
  Individual,
  Media,
  MediaTag,
  ParentChild,
  Partnership,
  User,
} from '../database/entities';
import { IndividualsService } from './individuals.service';

/** Zdarzenia, które osoba ma najwyżej raz: przy scalaniu łączymy je zamiast dublować. */
const SINGLE_EVENT_TYPES = new Set(['BIRT', 'CHR', 'BAPM', 'DEAT', 'BURI', 'CREM']);

const norm = (s: string | null | undefined): string => (s ?? '').trim().toLowerCase();

/**
 * Operacje na grafie rodziny: nowa osoba (także od razu jako krewny), podpięcie istniejącej osoby, odpięcie rodzica, kosz, scalanie duplikatów i wyszukiwanie możliwych duplikatów. Wszystkie zapisy idą w transakcji żądania (ChangesetInterceptor), więc błąd w połowie niczego nie zostawia, a całość trafia do historii zmian jako jedna zmiana.
 */
@Injectable()
export class GraphService {
  constructor(
    @InjectRepository(Individual) private readonly indiRepo: Repository<Individual>,
    @InjectRepository(ParentChild) private readonly pcRepo: Repository<ParentChild>,
    @InjectRepository(Partnership) private readonly partnerRepo: Repository<Partnership>,
    @InjectRepository(Event) private readonly eventRepo: Repository<Event>,
    @InjectRepository(EventParticipant) private readonly participantRepo: Repository<EventParticipant>,
    @InjectRepository(Media) private readonly mediaRepo: Repository<Media>,
    @InjectRepository(MediaTag) private readonly tagRepo: Repository<MediaTag>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    private readonly individuals: IndividualsService,
  ) {}

  /* ------------------------------------ nowa osoba ------------------------------------ */

  async create(input: CreatePersonInput): Promise<CreatePersonResult> {
    const anchor = input.relativeOf ? await this.mustLoad(input.relativeOf) : null;
    if (anchor && !input.kind) throw new BadRequestException('Podaj, kim nowa osoba jest dla wskazanej.');
    const treeId = anchor?.treeId ?? input.treeId;
    if (!treeId) throw new BadRequestException('Brak drzewa.');
    const given = input.given?.trim() || null;
    const surname = input.surname?.trim() || null;
    if (!given && !surname) throw new BadRequestException('Podaj imię albo nazwisko.');

    const sex: Sex = input.sex ?? (input.kind ? this.sexForKind(input.kind, anchor) : 'U');
    const full = [given, surname].filter(Boolean).join(' ');
    const indi = this.indiRepo.create({
      treeId,
      sex,
      names: [{ type: 'birth', given, surname, full }],
      primaryName: full,
      isLiving: false,
      deceased: false,
    });
    await this.indiRepo.save(indi);

    const hasBirth = !!(input.birthDateRaw?.trim() || input.birthPlace?.trim());
    const hasDeath = !!(input.deceased || input.deathDateRaw?.trim() || input.deathPlace?.trim());
    if (hasBirth) {
      await this.individuals.addEvent(indi.id, {
        type: 'BIRT',
        dateRaw: input.birthDateRaw?.trim() || null,
        placeName: input.birthPlace?.trim() || null,
      });
    }
    if (hasDeath) {
      await this.individuals.addEvent(indi.id, {
        type: 'DEAT',
        dateRaw: input.deathDateRaw?.trim() || null,
        placeName: input.deathPlace?.trim() || null,
      });
    }
    await this.individuals.resyncVitals(indi.id);
    if (!hasDeath) {
      // bez roku urodzenia nie da się zgadnąć, a nowo dodawane osoby bez daty śmierci to zwykle żyjący krewni
      const fresh = await this.mustLoad(indi.id);
      if (fresh.birthYear === null && !fresh.isLiving) {
        fresh.isLiving = true;
        await this.indiRepo.save(fresh);
      }
    }

    if (anchor && input.kind) await this.link(anchor, indi.id, input.kind, input.otherParentId);
    return { id: indi.id };
  }

  /** Podpięcie istniejącej osoby jako krewnego `anchorId`. */
  async linkExisting(anchorId: string, kind: RelativeKind, relativeId: string, otherParentId?: string | null): Promise<void> {
    if (anchorId === relativeId) throw new BadRequestException('Osoba nie może być własnym krewnym.');
    const anchor = await this.mustLoad(anchorId);
    const rel = await this.mustLoad(relativeId);
    if (rel.treeId !== anchor.treeId) throw new BadRequestException('Osoby są w różnych drzewach.');
    await this.link(anchor, rel.id, kind, otherParentId);
  }

  private async link(anchor: Individual, xId: string, kind: RelativeKind, otherParentId?: string | null): Promise<void> {
    const touched = new Set<string>([anchor.id, xId]);
    switch (kind) {
      case 'father':
      case 'mother': {
        const edges = await this.pcRepo.find({ where: { childId: anchor.id } });
        const current = edges.find((e) => e.parentRole === kind);
        if (current?.parentId === xId) return;
        if (current) {
          throw new ConflictException(`${anchor.primaryName} ma już w drzewie ${kind === 'father' ? 'ojca' : 'matkę'}.`);
        }
        await this.addParentEdge(xId, anchor.id, kind);
        // drugi rodzic dziecka staje się partnerem nowego rodzica (jedna linia pary nad dzieckiem)
        const other = edges.find((e) => e.parentId !== xId && e.parentRole !== kind);
        if (other) {
          await this.ensurePartnership(xId, other.parentId, anchor.treeId);
          touched.add(other.parentId);
        }
        break;
      }
      case 'son':
      case 'daughter': {
        await this.addParentEdge(anchor.id, xId, this.roleForSex(anchor.sex));
        const co = otherParentId === undefined ? await this.solePartner(anchor.id) : otherParentId;
        if (co && co !== anchor.id && co !== xId) {
          const coParent = await this.mustLoad(co);
          await this.addParentEdge(co, xId, this.roleForSex(coParent.sex));
          touched.add(co);
        }
        break;
      }
      case 'brother':
      case 'sister': {
        const edges = await this.pcRepo.find({ where: { childId: anchor.id } });
        if (!edges.length) {
          throw new BadRequestException(
            `Rodzeństwo łączymy przez wspólnych rodziców, a ${anchor.primaryName} nie ma ich w drzewie. Dodaj najpierw ojca lub matkę.`,
          );
        }
        for (const e of edges) {
          await this.addParentEdge(e.parentId, xId, e.parentRole);
          touched.add(e.parentId);
        }
        break;
      }
      case 'partner':
        await this.ensurePartnership(anchor.id, xId, anchor.treeId);
        break;
    }
    await this.recount([...touched]);
  }

  /* ------------------------------------ odpinanie / kosz ------------------------------------ */

  async unlinkParent(childId: string, parentId: string): Promise<void> {
    const edge = await this.pcRepo.findOne({ where: { childId, parentId } });
    if (!edge) throw new NotFoundException('Ta osoba nie jest rodzicem wskazanej.');
    await this.pcRepo.delete(edge.id);
    await this.recount([childId, parentId]);
  }

  /** Przeniesienie do kosza (soft delete). Związki osoby też trafiają do kosza; przywrócenie przez historię zmian. */
  async remove(id: string): Promise<void> {
    await this.mustLoad(id);
    const neighbours = await this.neighbourIds([id]);
    const partnerships = await this.partnerRepo.find({ where: [{ partnerAId: id }, { partnerBId: id }] });
    if (partnerships.length) await this.partnerRepo.softDelete(partnerships.map((p) => p.id));
    await this.indiRepo.softDelete(id);
    await this.recount(neighbours);
  }

  /* ------------------------------------ scalanie ------------------------------------ */

  /** Wchłania `otherId` w `keepId`: imiona, dane, zdarzenia, relacje, zdjęcia i konta przechodzą na `keepId`, a `otherId` trafia do kosza. */
  async merge(keepId: string, otherId: string, primaryNameFrom: 'keep' | 'other' = 'keep'): Promise<MergeResultDto> {
    if (keepId === otherId) throw new BadRequestException('Nie można scalić osoby z samą sobą.');
    const keep = await this.mustLoad(keepId);
    const other = await this.mustLoad(otherId);
    if (keep.treeId !== other.treeId) throw new BadRequestException('Osoby są w różnych drzewach.');
    const warnings: string[] = [];
    const neighbours = await this.neighbourIds([keepId, otherId]);

    this.mergeScalars(keep, other, primaryNameFrom);
    await this.indiRepo.save(keep);

    // zdarzenia osoby
    const keepEvents = await this.eventRepo.find({ where: { individualId: keepId } });
    const otherEvents = await this.eventRepo.find({ where: { individualId: otherId } });
    await this.absorbEvents(otherEvents, keepEvents, (e) => (e.individualId = keepId), warnings);
    await this.participantRepo.update({ individualId: otherId }, { individualId: keepId });

    // rodzice
    const keepParents = await this.pcRepo.find({ where: { childId: keepId } });
    for (const e of await this.pcRepo.find({ where: { childId: otherId } })) {
      if (e.parentId === keepId || keepParents.some((k) => k.parentId === e.parentId)) {
        await this.pcRepo.delete(e.id);
      } else if (e.parentRole !== 'parent' && keepParents.some((k) => k.parentRole === e.parentRole)) {
        const p = await this.indiRepo.findOne({ where: { id: e.parentId } });
        warnings.push(
          `${e.parentRole === 'father' ? 'Ojciec' : 'Matka'} z usuwanego rekordu (${p?.primaryName ?? '…'}) różni się od obecnego, więc go nie przeniosłem.`,
        );
        await this.pcRepo.delete(e.id);
      } else {
        e.childId = keepId;
        await this.pcRepo.save(e);
        keepParents.push(e);
      }
    }

    // dzieci
    for (const e of await this.pcRepo.find({ where: { parentId: otherId } })) {
      const dup = await this.pcRepo.findOne({ where: { parentId: keepId, childId: e.childId } });
      if (dup || e.childId === keepId) await this.pcRepo.delete(e.id);
      else {
        e.parentId = keepId;
        await this.pcRepo.save(e);
      }
    }

    // związki
    const keepPs = await this.partnerRepo.find({ where: [{ partnerAId: keepId }, { partnerBId: keepId }] });
    const spouseOf = (p: Partnership, me: string) => (p.partnerAId === me ? p.partnerBId : p.partnerAId);
    for (const p of await this.partnerRepo.find({ where: [{ partnerAId: otherId }, { partnerBId: otherId }] })) {
      const spouse = spouseOf(p, otherId);
      const dup = keepPs.find((k) => spouse && spouseOf(k, keepId) === spouse);
      if (spouse === keepId) {
        await this.eventRepo.delete({ partnershipId: p.id });
        await this.partnerRepo.delete(p.id);
      } else if (dup) {
        // ten sam małżonek w obu rekordach: jeden związek, zdarzenia pary łączone
        const dupEvents = await this.eventRepo.find({ where: { partnershipId: dup.id } });
        const pEvents = await this.eventRepo.find({ where: { partnershipId: p.id } });
        await this.absorbEvents(pEvents, dupEvents, (e) => (e.partnershipId = dup.id), warnings);
        const dupPhoto = await this.mediaRepo.findOne({ where: { partnershipId: dup.id } });
        for (const m of await this.mediaRepo.find({ where: { partnershipId: p.id } })) {
          if (dupPhoto) await this.mediaRepo.delete(m.id);
          else {
            m.partnershipId = dup.id;
            await this.mediaRepo.save(m);
          }
        }
        if (p.type === 'married' && dup.type !== 'married') {
          dup.type = 'married';
          await this.partnerRepo.save(dup);
        }
        await this.partnerRepo.delete(p.id);
      } else {
        if (p.partnerAId === otherId) p.partnerAId = keepId;
        else p.partnerBId = keepId;
        await this.partnerRepo.save(p);
        keepPs.push(p);
      }
    }

    // zdjęcia, oznaczenia, konta
    await this.mediaRepo.update({ individualId: otherId }, { individualId: keepId });
    for (const t of await this.tagRepo.find({ where: { individualId: otherId } })) {
      const dup = await this.tagRepo.findOne({ where: { mediaId: t.mediaId, individualId: keepId } });
      if (dup) await this.tagRepo.delete(t.id);
      else {
        t.individualId = keepId;
        await this.tagRepo.save(t);
      }
    }
    await this.userRepo.update({ individualId: otherId }, { individualId: keepId });

    await this.indiRepo.softDelete(otherId);
    await this.individuals.resyncVitals(keepId);
    await this.recount([keepId, ...neighbours]);
    return { keptId: keepId, warnings };
  }

  /** Imiona (główne z wybranego rekordu, warianty z obu), pola puste uzupełnione z drugiego, listy połączone. */
  private mergeScalars(keep: Individual, other: Individual, primaryNameFrom: 'keep' | 'other'): void {
    const [first, second] = primaryNameFrom === 'other' ? [other.names, keep.names] : [keep.names, other.names];
    const names: PersonName[] = [...(first ?? [])];
    for (const n of second ?? []) {
      if (names.some((m) => norm(m.full) === norm(n.full))) continue;
      // drugie imię „z urodzenia” zostaje jako wariant, żeby nie było dwóch nazwisk rodowych
      names.push(n.type === 'birth' && names.some((m) => m.type === 'birth') ? { ...n, type: 'aka' } : n);
    }
    if (names.length) {
      keep.names = names;
      keep.primaryName = names[0].full?.trim() || keep.primaryName;
    }
    if (keep.sex === 'U' && other.sex !== 'U') keep.sex = other.sex;
    if (other.bio?.trim() && norm(other.bio) !== norm(keep.bio)) {
      keep.bio = keep.bio?.trim() ? `${keep.bio.trim()}\n\n${other.bio.trim()}` : other.bio;
    }
    for (const f of ['linkedinUrl', 'xUrl', 'facebookUrl', 'instagramUrl'] as const) {
      if (!keep[f] && other[f]) keep[f] = other[f];
    }
    if (!keep.photoMediaId && !keep.photoUrl && (other.photoMediaId || other.photoUrl)) {
      keep.photoMediaId = other.photoMediaId;
      keep.photoUrl = other.photoUrl;
    }
    const uniq = <T>(arr: T[], key: (x: T) => string) => {
      const seen = new Set<string>();
      return arr.filter((x) => (seen.has(key(x)) ? false : (seen.add(key(x)), true)));
    };
    keep.emails = uniq([...(keep.emails ?? []), ...(other.emails ?? [])], (e) => norm(e));
    keep.links = uniq([...(keep.links ?? []), ...(other.links ?? [])], (l) => norm(l.url));
    keep.awards = uniq([...(keep.awards ?? []), ...(other.awards ?? [])], (a) => `${norm(a.name)}|${a.date ?? ''}`);
    keep.experience = uniq([...(keep.experience ?? []), ...(other.experience ?? [])], (x) => JSON.stringify(x));
  }

  /** Przenosi zdarzenia `source` do właściciela `target`; to samo zdarzenie (ten sam typ i zgodna data) łączy w jedno, uzupełniając datę, miejsce, opis i uczestników. */
  private async absorbEvents(
    source: Event[],
    target: Event[],
    reassign: (e: Event) => void,
    warnings: string[],
  ): Promise<void> {
    for (const oe of source) {
      const match = SINGLE_EVENT_TYPES.has(oe.type) || oe.type === 'MARR'
        ? target.find((k) => k.type === oe.type && gedcomDatesCompatible(k.date, oe.date))
        : target.find(
            (k) =>
              k.type === oe.type &&
              JSON.stringify(k.date ?? null) === JSON.stringify(oe.date ?? null) &&
              norm(k.placeName) === norm(oe.placeName) &&
              norm(k.value) === norm(oe.value),
          );
      if (!match) {
        if (SINGLE_EVENT_TYPES.has(oe.type) && target.some((k) => k.type === oe.type)) {
          warnings.push(`Dwie różne daty zdarzenia ${oe.type} (${oe.date?.raw ?? 'bez daty'}): zostawiłem obie do sprawdzenia.`);
        }
        reassign(oe);
        await this.eventRepo.save(oe);
        target.push(oe);
        continue;
      }
      if (!gedcomDateCovers(match.date, oe.date)) match.date = oe.date;
      const mp = norm(match.placeName);
      const op = norm(oe.placeName);
      // dokładniejsze miejsce wygrywa: „Pittsburgh, Allegheny County, Pennsylvania” zamiast samego „Pennsylvania”
      if (op && (!mp || (op !== mp && op.includes(mp)))) {
        match.placeName = oe.placeName;
        match.placeId = oe.placeId;
      }
      if (!match.value?.trim() && oe.value?.trim()) match.value = oe.value;
      await this.eventRepo.save(match);
      const known = await this.participantRepo.find({ where: { eventId: match.id } });
      for (const part of await this.participantRepo.find({ where: { eventId: oe.id } })) {
        const dup = known.some((k) =>
          part.individualId ? k.individualId === part.individualId : !k.individualId && norm(k.name) === norm(part.name),
        );
        if (dup) await this.participantRepo.delete(part.id);
        else {
          part.eventId = match.id;
          await this.participantRepo.save(part);
        }
      }
      await this.eventRepo.delete(oe.id);
    }
  }

  /* ------------------------------------ duplikaty ------------------------------------ */

  /** Możliwe duplikaty: to samo pierwsze imię, zgodna płeć i lata, a do tego zbieżne daty, nazwisko lub wspólny małżonek/rodzic/dziecko. Pomija pary spokrewnione wprost i oznaczone jako „to nie duplikat”. */
  async duplicates(treeId: string, locale: Locale): Promise<DuplicatePairDto[]> {
    const rows: Array<Record<string, unknown> & { a: string; b: string; score: number }> = await this.indiRepo.query(
      `WITH base AS (
         SELECT i.id, i.sex, i."birthYear" AS by, i."deathYear" AS dy,
                i."birthDate"->'date' AS bd, i."deathDate"->'date' AS dd,
                lower(split_part(btrim(coalesce(nullif(i.names->0->>'given', ''), i."primaryName")), ' ', 1)) AS g,
                coalesce((SELECT array_agg(DISTINCT lower(n->>'surname')) FROM jsonb_array_elements(i.names) n
                           WHERE coalesce(n->>'surname', '') <> ''), '{}') AS sn
           FROM individuals i
          WHERE i."treeId" = $1 AND i."deletedAt" IS NULL),
       cand AS (
         SELECT a.id AS a, b.id AS b, a.bd AS abd, b.bd AS bbd, a.dd AS add_, b.dd AS bdd,
                a.by AS aby, b.by AS bby, a.dy AS ady, b.dy AS bdy, a.sn AS asn, b.sn AS bsn
           FROM base a JOIN base b ON a.g = b.g AND a.id < b.id AND length(a.g) > 1 AND a.g <> '…'
            AND (a.sex = b.sex OR a.sex = 'U' OR b.sex = 'U')
            AND (a.by IS NULL OR b.by IS NULL OR abs(a.by - b.by) <= 1)
            AND (a.dy IS NULL OR b.dy IS NULL OR a.dy = b.dy)),
       ids AS (SELECT a AS id FROM cand UNION SELECT b FROM cand),
       sp AS (
         SELECT ids.id, array_agg(CASE WHEN p."partnerAId" = ids.id THEN p."partnerBId" ELSE p."partnerAId" END) AS arr
           FROM ids JOIN partnerships p ON p."deletedAt" IS NULL AND (p."partnerAId" = ids.id OR p."partnerBId" = ids.id)
          GROUP BY ids.id),
       par AS (SELECT ids.id, array_agg(pc."parentId") AS arr FROM ids JOIN parent_child pc ON pc."childId" = ids.id GROUP BY ids.id),
       chi AS (SELECT ids.id, array_agg(pc."childId") AS arr FROM ids JOIN parent_child pc ON pc."parentId" = ids.id GROUP BY ids.id),
       flags AS (
         SELECT c.a, c.b,
                coalesce(c.abd ? 'day' AND c.abd = c.bbd, false) AS "sameBirthDate",
                coalesce(c.add_ ? 'day' AND c.add_ = c.bdd, false) AS "sameDeathDate",
                coalesce(c.aby = c.bby, false) AS "sameBirthYear",
                coalesce(c.ady = c.bdy, false) AS "sameDeathYear",
                (c.asn && c.bsn) AS "sameSurname",
                coalesce(sa.arr && sb.arr, false) AS "sharedSpouse",
                coalesce(pa.arr && pb.arr, false) AS "sharedParent",
                coalesce(ca.arr && cb.arr, false) AS "sharedChild",
                (c.b = ANY(coalesce(sa.arr, '{}') || coalesce(pa.arr, '{}') || coalesce(ca.arr, '{}'))) AS direct
           FROM cand c
           LEFT JOIN sp sa ON sa.id = c.a LEFT JOIN sp sb ON sb.id = c.b
           LEFT JOIN par pa ON pa.id = c.a LEFT JOIN par pb ON pb.id = c.b
           LEFT JOIN chi ca ON ca.id = c.a LEFT JOIN chi cb ON cb.id = c.b
          WHERE NOT EXISTS (SELECT 1 FROM duplicate_dismissals d WHERE d."aId" = c.a AND d."bId" = c.b)),
       scored AS (
         SELECT *,
                (CASE WHEN "sameBirthDate" THEN 4 WHEN "sameBirthYear" THEN 1 ELSE 0 END)
              + (CASE WHEN "sameDeathDate" THEN 4 WHEN "sameDeathYear" THEN 1 ELSE 0 END)
              + (CASE WHEN "sameSurname" THEN 1 ELSE 0 END)
              + (CASE WHEN "sharedSpouse" THEN 4 ELSE 0 END)
              + (CASE WHEN "sharedParent" THEN 3 ELSE 0 END)
              + (CASE WHEN "sharedChild" THEN 3 ELSE 0 END) AS score
           FROM flags WHERE NOT direct)
       SELECT * FROM scored
        WHERE score >= 5 OR ("sharedSpouse" AND score >= 4) OR ("sameBirthDate" AND "sameDeathDate")
        ORDER BY score DESC
        LIMIT 300`,
      [treeId],
    );
    if (!rows.length) return [];
    const people = await this.indiRepo.find({ where: { id: In(rows.flatMap((r) => [r.a, r.b])) } });
    const byId = new Map(people.map((p) => [p.id, p]));
    const REASONS: DuplicateReason[] = [
      'sameBirthDate',
      'sameDeathDate',
      'sameBirthYear',
      'sameDeathYear',
      'sameSurname',
      'sharedSpouse',
      'sharedParent',
      'sharedChild',
    ];
    const out: DuplicatePairDto[] = [];
    for (const r of rows) {
      const a = byId.get(r.a);
      const b = byId.get(r.b);
      if (!a || !b) continue;
      // rekord „lepszy” (z importu GEDCOM albo z większą liczbą danych) po lewej, jako proponowany do zachowania
      const [left, right] = this.richness(b) > this.richness(a) ? [b, a] : [a, b];
      out.push({
        a: this.individuals.toCard(left, locale),
        b: this.individuals.toCard(right, locale),
        score: Number(r.score),
        reasons: REASONS.filter((k) => r[k] === true).filter(
          (k) => !(k === 'sameBirthYear' && r.sameBirthDate) && !(k === 'sameDeathYear' && r.sameDeathDate),
        ),
      });
    }
    return out;
  }

  async dismissDuplicate(treeId: string, aId: string, bId: string, userId: string | null): Promise<void> {
    const [x, y] = aId < bId ? [aId, bId] : [bId, aId];
    await this.indiRepo.query(
      `INSERT INTO duplicate_dismissals ("treeId", "aId", "bId", "userId") VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [treeId, x, y, userId],
    );
  }

  private richness(i: Individual): number {
    return (i.xref ? 3 : 0) + (i.hasParents ? 1 : 0) + Math.min(i.childCount, 3) + (i.photoUrl ? 1 : 0) + (i.bio ? 1 : 0);
  }

  /* ------------------------------------ pomocnicze ------------------------------------ */

  private async mustLoad(id: string): Promise<Individual> {
    const indi = await this.indiRepo.findOne({ where: { id } });
    if (!indi) throw new NotFoundException(`Osoba ${id} nie istnieje`);
    return indi;
  }

  private sexForKind(kind: RelativeKind, anchor: Individual | null): Sex {
    if (kind === 'father' || kind === 'brother' || kind === 'son') return 'M';
    if (kind === 'mother' || kind === 'sister' || kind === 'daughter') return 'F';
    return anchor?.sex === 'M' ? 'F' : anchor?.sex === 'F' ? 'M' : 'U';
  }

  private roleForSex(sex: Sex): 'father' | 'mother' | 'parent' {
    return sex === 'M' ? 'father' : sex === 'F' ? 'mother' : 'parent';
  }

  /** Jedyny partner osoby (do domyślnego drugiego rodzica dziecka); przy kilku związkach null. */
  private async solePartner(id: string): Promise<string | null> {
    const ps = await this.partnerRepo.find({ where: [{ partnerAId: id }, { partnerBId: id }] });
    if (ps.length !== 1) return null;
    return (ps[0].partnerAId === id ? ps[0].partnerBId : ps[0].partnerAId) ?? null;
  }

  private async addParentEdge(parentId: string, childId: string, role: 'father' | 'mother' | 'parent'): Promise<void> {
    if (parentId === childId) throw new BadRequestException('Osoba nie może być własnym rodzicem.');
    if (await this.pcRepo.findOne({ where: { parentId, childId } })) return;
    if (role !== 'parent') {
      const taken = await this.pcRepo.findOne({ where: { childId, parentRole: role } });
      if (taken) {
        const child = await this.indiRepo.findOne({ where: { id: childId } });
        throw new ConflictException(`${child?.primaryName ?? 'Ta osoba'} ma już w drzewie ${role === 'father' ? 'ojca' : 'matkę'}.`);
      }
    }
    const child = await this.mustLoad(childId);
    const last = await this.pcRepo.findOne({ where: { parentId }, order: { sortOrder: 'DESC' } });
    await this.pcRepo.save(
      this.pcRepo.create({
        treeId: child.treeId,
        parentId,
        childId,
        parentRole: role,
        pedigree: 'birth',
        sortOrder: (last?.sortOrder ?? -1) + 1,
      }),
    );
  }

  private async ensurePartnership(aId: string, bId: string, treeId: string): Promise<void> {
    if (aId === bId) throw new BadRequestException('Osoba nie może być własnym partnerem.');
    const existing = await this.partnerRepo.findOne({
      where: [
        { partnerAId: aId, partnerBId: bId },
        { partnerAId: bId, partnerBId: aId },
      ],
    });
    if (existing) return;
    const last = await this.partnerRepo.findOne({
      where: [{ partnerAId: aId }, { partnerBId: aId }],
      order: { sortOrder: 'DESC' },
    });
    await this.partnerRepo.save(
      this.partnerRepo.create({
        treeId,
        partnerAId: aId,
        partnerBId: bId,
        type: 'married',
        sortOrder: (last?.sortOrder ?? -1) + 1,
      }),
    );
  }

  /** Rodzice, dzieci i partnerzy podanych osób (do przeliczenia liczników po zmianie). */
  private async neighbourIds(ids: string[]): Promise<string[]> {
    const rows: Array<{ id: string }> = await this.indiRepo.query(
      `SELECT "parentId" AS id FROM parent_child WHERE "childId" = ANY($1::uuid[])
       UNION SELECT "childId" FROM parent_child WHERE "parentId" = ANY($1::uuid[])
       UNION SELECT "partnerAId" FROM partnerships WHERE "partnerBId" = ANY($1::uuid[]) AND "partnerAId" IS NOT NULL
       UNION SELECT "partnerBId" FROM partnerships WHERE "partnerAId" = ANY($1::uuid[]) AND "partnerBId" IS NOT NULL`,
      [ids],
    );
    return rows.map((r) => r.id);
  }

  /** Przelicza zdenormalizowane `hasParents` i `childCount` (z pominięciem osób w koszu). */
  private async recount(ids: string[]): Promise<void> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return;
    await this.indiRepo.query(
      `UPDATE individuals i SET
         "hasParents" = EXISTS (SELECT 1 FROM parent_child pc JOIN individuals p ON p.id = pc."parentId" AND p."deletedAt" IS NULL
                                 WHERE pc."childId" = i.id),
         "childCount" = (SELECT count(*) FROM parent_child pc JOIN individuals c ON c.id = pc."childId" AND c."deletedAt" IS NULL
                          WHERE pc."parentId" = i.id)
       WHERE i.id = ANY($1::uuid[])`,
      [unique],
    );
  }
}
