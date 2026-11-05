import type { Bundle, BundlePayload, PersonCard, SpouseRelation } from '@rodno/shared';

interface GraphUnion {
  spouseId: string | null;
  relation: SpouseRelation | null;
  childIds: string[];
}

/**
 * Silnik drzewa Rodno, część "layout" (spec §11: layout odseparowany od renderera).
 * Widok rodzinny wokół focal-a:
 *   • w dół: las potomków zakorzeniony na pokoleniu RODZICÓW: rodzice (para obok siebie) + ich rodzeństwo (wujowie/ciotki) z małżonkami; niżej focal + rodzeństwo + kuzyni (z małżonkami) i ich dzieci,
 *   • w górę: pedigree przodków, każda PARA obok siebie, pokolenia rozsuwane na szerokość,
 *   • placeholdery „+ Ojciec / + Matka" nad osobami bez rodziców w drzewie (jak MyHeritage).
 *
 * Layout = porządny tidy-tree: najpierw mierzymy szerokość poddrzew (para jako jednostka), potem układamy bez nakładania, parę centrując w jej bloku → małżonkowie zawsze przy sobie. Rodzice wiszą nad kotwicą dziecka (środek pary; osoba z dwoma i więcej związkami → sama osoba), a nie nad środkiem jego szerokiego bloku.
 * Trzy i więcej związków: pierwszy po prawej, drugi po lewej, kolejne dalej po prawej za pierwszym małżonkiem (linia pary nieco niżej, za kafelkiem poprzedniego małżonka); każdy blok dzieci pod swoją parą, dzieci bez drugiego rodzica pod samą osobą.
 */

export const CARD_W = 210;
export const CARD_H = 92;
const H_GAP = 30;
const SPOUSE_GAP = H_GAP; // odstęp w parze = odstęp między rodzeństwem
const V_GAP = 76;
const DY = CARD_H + V_GAP;
const MARGIN = 56;

export type NodeRole = 'focal' | 'ancestor' | 'descendant' | 'spouse' | 'sibling';

export interface PositionedNode {
  card: PersonCard;
  x: number;
  y: number;
  role: NodeRole;
}

export interface PlaceholderNode {
  x: number;
  y: number;
  w: number;
  h: number;
  slot: 'father' | 'mother';
  forId: string;
  forName: string;
}

export interface TreeLink {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  kind: 'parent' | 'spouse' | 'placeholder';
  relation?: SpouseRelation;
}

export interface TreeLayout {
  nodes: PositionedNode[];
  links: TreeLink[];
  placeholders: PlaceholderNode[];
  width: number;
  height: number;
}

interface DUnion {
  spouseId: string | null;
  relation: SpouseRelation | null;
  kids: DNode[];
}

interface DNode {
  id: string;
  /** Osoba z najwyżej dwoma związkami: pierwszy związek → po prawej, drugi → po lewej. */
  right: DUnion | null;
  left: DUnion | null;
  /** Trzy i więcej związków: wszystkie niepuste związki w kolejności (wtedy right/left = null), układane przez computeMultiGeom. */
  multi: DUnion[] | null;
}

/** Jeden związek w układzie wielu związków: pozycja małżonka i punkt zejścia kreski do dzieci (względem lewej krawędzi karty osoby), `lineDy` = obniżenie linii pary względem środka kafelka. */
interface DSeg {
  u: DUnion;
  spouseLeft: number | null;
  drop: number | null;
  lineDy: number;
}

/** Geometria węzła lasu potomków, wszystko względem lewej krawędzi karty osoby (=0). */
interface DGeom {
  /** Zasięg całego bloku węzła (osoba, małżonkowie, dzieci). */
  left: number;
  right: number;
  rsLeft: number | null;
  /** Punkt zejścia kreski do dzieci prawego związku. */
  rightCenter: number | null;
  lsLeft: number | null;
  leftCenter: number | null;
  /** Kotwica: punkt, nad którym powinni wisieć rodzice tej osoby (środek pary albo sama osoba, gdy stoi między dwoma związkami). */
  anchor: number;
  /** Tylko dla osoby z trzema i więcej związkami (DNode.multi); wtedy pola right/left powyżej są puste. */
  segs: DSeg[] | null;
}

interface ACouple {
  fatherId: string | null;
  motherId: string | null;
  fatherUp: ACouple | null;
  motherUp: ACouple | null;
}

export class TreeGraph {
  readonly cards = new Map<string, PersonCard>();
  private readonly parents = new Map<string, { fatherId: string | null; motherId: string | null }>();
  private readonly children = new Map<string, string[]>();
  private readonly spouse = new Map<string, string | null>();
  private readonly spouseRel = new Map<string, SpouseRelation>();
  private readonly unions = new Map<string, GraphUnion[]>();
  private readonly siblings = new Map<string, string[]>();
  readonly expanded = new Set<string>();

  /** Czyści cały stan (po dodaniu, scaleniu lub usunięciu osoby drzewo wczytuje się od nowa). */
  reset(): void {
    this.cards.clear();
    this.parents.clear();
    this.children.clear();
    this.spouse.clear();
    this.spouseRel.clear();
    this.unions.clear();
    this.siblings.clear();
    this.expanded.clear();
  }

  ingestBundle(b: Bundle): void {
    const sid = b.self.id;
    this.cards.set(sid, b.self);
    this.parents.set(sid, {
      fatherId: b.father?.id ?? null,
      motherId: b.mother?.id ?? null,
    });
    if (b.father) this.cards.set(b.father.id, b.father);
    if (b.mother) this.cards.set(b.mother.id, b.mother);
    // Związki (każdy: małżonek + relacja + dzieci). spouse/children/spouseRel = kompat (1. związek / wszystkie dzieci).
    const us: GraphUnion[] = (b.unions ?? []).map((u) => {
      if (u.spouse) this.cards.set(u.spouse.id, u.spouse);
      const childIds = u.children.map((c) => {
        this.cards.set(c.id, c);
        return c.id;
      });
      return { spouseId: u.spouse?.id ?? null, relation: u.relation, childIds };
    });
    this.unions.set(sid, us);
    const firstU = us[0];
    this.spouse.set(sid, firstU?.spouseId ?? null);
    if (firstU?.spouseId && firstU.relation) {
      this.spouseRel.set(sid, firstU.relation);
      this.spouseRel.set(firstU.spouseId, firstU.relation);
    }
    this.children.set(sid, us.flatMap((u) => u.childIds));
    if (b.siblings) {
      this.siblings.set(
        sid,
        b.siblings.map((s) => {
          this.cards.set(s.id, s);
          return s.id;
        }),
      );
    }
    this.expanded.add(sid);
  }

  ingestPayload(p: BundlePayload): void {
    for (const b of p.bundles) this.ingestBundle(b);
  }

  hasCard(id: string): boolean {
    return this.cards.has(id);
  }

  /** Czy znamy rodziców osoby (bundle wczytany) i czy ma ojca/matkę (do menu „dodaj"). */
  parentInfo(id: string): { known: boolean; hasFather: boolean; hasMother: boolean } {
    const rel = this.parents.get(id);
    if (!rel) return { known: false, hasFather: false, hasMother: false };
    return { known: true, hasFather: !!rel.fatherId, hasMother: !!rel.motherId };
  }

  canExpandUp(id: string): boolean {
    const card = this.cards.get(id);
    if (!card?.hasParents) return false;
    const rel = this.parents.get(id);
    return !rel || (!rel.fatherId && !rel.motherId);
  }

  canExpandDown(id: string): boolean {
    const card = this.cards.get(id);
    if (!card || card.childCount === 0) return false;
    return (this.children.get(id)?.length ?? 0) === 0;
  }

  private known(id: string | null | undefined): id is string {
    return !!id && this.cards.has(id);
  }

  private coupleWidth(hasSpouse: boolean): number {
    return hasSpouse ? 2 * CARD_W + SPOUSE_GAP : CARD_W;
  }

  /* --------------------------------- layout --------------------------------- */

  layout(focalId: string): TreeLayout {
    const pos = new Map<string, PositionedNode>();
    // Relacja dziecko→para wprost z lasu potomków (działa też dla liści, których własny bundle nie został pobrany, więc this.parents ich nie zna). `dropX` = zaplanowany punkt zejścia kreski do dzieci (środek ich bloku).
    const kidParents = new Map<string, { p1: string; p2: string | null; dropX: number; dropDy: number }>();
    // Obniżenie linii pary (klucz = posortowane id pary) dla kolejnych małżonków po prawej w układzie wielu związków.
    const pairLineDy = new Map<string, number>();
    if (!this.cards.has(focalId)) {
      return { nodes: [], links: [], placeholders: [], width: 0, height: 0 };
    }

    /* ----- 1. struktura lasu potomków (para = jednostka, globalny visited) ----- */
    const dVisited = new Set<string>();
    const buildDesc = (id: string): DNode => {
      dVisited.add(id);
      const built: DUnion[] = (this.unions.get(id) ?? []).map((u) => {
        const sp =
          u.spouseId && this.cards.has(u.spouseId) && !dVisited.has(u.spouseId)
            ? u.spouseId
            : null;
        if (sp) dVisited.add(sp);
        const kids = u.childIds
          .filter((k) => this.cards.has(k) && !dVisited.has(k))
          .map((k) => buildDesc(k));
        return { spouseId: sp, relation: u.relation, kids };
      });
      // Najwyżej dwa związki: układ klasyczny (bez zmian). Więcej: pomijamy puste (małżonek już odwiedzony i brak dzieci), a jeśli dalej zostają trzy i więcej, układ wielu związków.
      if (built.length <= 2) return { id, right: built[0] ?? null, left: built[1] ?? null, multi: null };
      const nonEmpty = built.filter((u) => u.spouseId || u.kids.length > 0);
      if (nonEmpty.length <= 2) {
        return { id, right: nonEmpty[0] ?? null, left: nonEmpty[1] ?? null, multi: null };
      }
      return { id, right: null, left: null, multi: nonEmpty };
    };

    const frel = this.parents.get(focalId);
    const fatherId = this.known(frel?.fatherId) ? frel!.fatherId! : null;
    const motherId = this.known(frel?.motherId) ? frel!.motherId! : null;

    let rootIds: string[];
    if (fatherId || motherId) {
      const patUncles = fatherId
        ? (this.siblings.get(fatherId) ?? []).filter((u) => this.known(u) && u !== fatherId)
        : [];
      const matUncles = motherId
        ? (this.siblings.get(motherId) ?? []).filter((u) => this.known(u) && u !== motherId)
        : [];
      rootIds = [];
      if (fatherId) rootIds.push(...patUncles, fatherId);
      else if (motherId) rootIds.push(motherId);
      if (fatherId) rootIds.push(...matUncles);
    } else {
      const sibs = (this.siblings.get(focalId) ?? []).filter((s) => this.known(s) && s !== focalId);
      rootIds = [...sibs, focalId];
    }
    const roots = rootIds.filter((r) => !dVisited.has(r)).map((r) => buildDesc(r));

    // Blok dzieci jednej pary: `w` = szerokość (bloki dzieci ciasno obok siebie), `d` = odległość punktu zejścia kreski od lewej krawędzi bloku. Punkt to środek „rdzenia” grupy: od lewego brzegu rdzenia pierwszego dziecka do prawego brzegu rdzenia ostatniego, gdzie rdzeń = największy symetryczny odcinek wokół kotwicy dziecka mieszczący się w jego bloku. Przy zwykłych (symetrycznych) blokach to dokładnie środek bloku, a gdy skrajne dziecko ma blok niesymetryczny (np. osoba z dwoma związkami albo z wieloma dziećmi po jednej stronie), jego nadmiarowa szerokość nie odciąga rodziców od samego dziecka.
    const kidsBlock = (kids: DNode[]): { w: number; d: number } => {
      if (kids.length === 0) return { w: 0, d: 0 };
      const w = kids.reduce((a, k) => a + measureD(k), 0) + H_GAP * (kids.length - 1);
      const core = (k: DNode) => {
        const g = nodeGeom(k);
        const a = g.anchor - g.left; // kotwica względem lewej krawędzi bloku dziecka
        const h = Math.min(g.anchor - g.left, g.right - g.anchor);
        return { lo: a - h, hi: a + h };
      };
      const first = core(kids[0]!);
      const last = kids[kids.length - 1]!;
      const lastCore = core(last);
      const lastLeft = w - measureD(last);
      return { w, d: (first.lo + lastLeft + lastCore.hi) / 2 };
    };

    // Geometria węzła względem lewej krawędzi karty osoby (=0). Para = jednostka. Prawy związek rośnie w prawo, lewy w lewo. Gdy OBA związki mają dzieci, rozsuwamy małżonków o szerokość dzieci, by grupy dzieci spotykały się na środku osoby (bez nakładania). Węzły się nie zmieniają w trakcie layoutu, więc geometrię liczymy raz (cache).
    const geomCache = new Map<DNode, DGeom>();
    const nodeGeom = (n: DNode): DGeom => {
      let g = geomCache.get(n);
      if (!g) {
        g = computeGeom(n);
        geomCache.set(n, g);
      }
      return g;
    };
    const computeGeom = (n: DNode): DGeom => {
      if (n.multi) return computeMultiGeom(n.multi);
      const pc = CARD_W / 2;
      const rk = n.right ? kidsBlock(n.right.kids) : { w: 0, d: 0 };
      const lk = n.left ? kidsBlock(n.left.kids) : { w: 0, d: 0 };
      const rkw = rk.w;
      const lkw = lk.w;
      // Gdy OBA związki mają dzieci: blok dzieci idzie z boku osoby, a małżonek jest wyśrodkowany NAD swoimi dziećmi (blisko kreski w dół), więc grupy się nie nakładają.
      const bothKids = rkw > 0 && lkw > 0;
      let right = CARD_W;
      let left = 0;
      let rsLeft: number | null = null;
      let rightCenter: number | null = null;
      let lsLeft: number | null = null;
      let leftCenter: number | null = null;

      if (n.right) {
        if (bothKids) {
          rightCenter = CARD_W + H_GAP + rk.d; // dzieci na prawo od osoby
          right = Math.max(right, CARD_W + H_GAP + rkw);
          if (n.right.spouseId) {
            rsLeft = rightCenter + SPOUSE_GAP; // żona DELIKATNIE W BOK (na prawo od kreski w dół)
            right = Math.max(right, rsLeft + CARD_W);
          }
        } else {
          if (n.right.spouseId) {
            rsLeft = CARD_W + SPOUSE_GAP;
            right = Math.max(right, rsLeft + CARD_W);
            rightCenter = (pc + rsLeft + CARD_W / 2) / 2;
          } else {
            rightCenter = pc;
          }
          if (rkw > 0) {
            right = Math.max(right, rightCenter - rk.d + rkw);
            left = Math.min(left, rightCenter - rk.d);
          }
        }
      }
      if (n.left) {
        if (bothKids) {
          leftCenter = -(H_GAP + lkw) + lk.d;
          left = Math.min(left, -(H_GAP + lkw));
          if (n.left.spouseId) {
            lsLeft = leftCenter - SPOUSE_GAP - CARD_W; // żona delikatnie w bok (na lewo od kreski)
            left = Math.min(left, lsLeft);
          }
        } else {
          if (n.left.spouseId) {
            lsLeft = -SPOUSE_GAP - CARD_W;
            left = Math.min(left, lsLeft);
            leftCenter = (pc + lsLeft + CARD_W / 2) / 2;
          } else {
            leftCenter = pc;
          }
          if (lkw > 0) {
            left = Math.min(left, leftCenter - lk.d);
            right = Math.max(right, leftCenter - lk.d + lkw);
          }
        }
      }
      // Kotwica: jeden związek → środek pary (= środek bloku, jak w zwykłym tidy-tree); osoba między dwoma związkami → sama osoba (jej bloki dzieci i małżonkowie rozchodzą się w obie strony, więc środek bloku bywa daleko od niej).
      const rVis = !!n.right && (!!n.right.spouseId || n.right.kids.length > 0);
      const lVis = !!n.left && (!!n.left.spouseId || n.left.kids.length > 0);
      const anchor = rVis && lVis ? pc : rVis ? rightCenter! : lVis ? leftCenter! : pc;
      return { left, right, rsLeft, rightCenter, lsLeft, leftCenter, anchor, segs: null };
    };

    // Układ osoby z trzema i więcej związkami. Rząd kafelków: [małżonek 2] osoba [małżonek 1] [małżonek 3] [małżonek 4] …; rząd dzieci: [dzieci 2] [dzieci bez 2. rodzica, pod osobą] [dzieci 1] [dzieci 3] … Punkt zejścia kreski leży w szczelinie tuż przed (po prawej) lub tuż za (po lewej) kafelkiem małżonka, na środku „rdzenia” jego bloku dzieci; bloki dzieci idą ciasno obok siebie, a gdy blok trzeba odsunąć, małżonek przesuwa się razem z nim. Kolejni małżonkowie po prawej mają linię pary obniżoną (biegnie za kafelkiem poprzedniego), żeby było widać, że łączy ich z osobą.
    const computeMultiGeom = (unions: DUnion[]): DGeom => {
      const pc = CARD_W / 2;
      const half = SPOUSE_GAP / 2;
      const lineDy = (j: number) => Math.min(j * 12, CARD_H / 2 - 8);
      const withSpouse = unions.filter((u) => u.spouseId);
      const soloKids = unions.filter((u) => !u.spouseId).flatMap((u) => u.kids);
      const R = withSpouse.filter((_, i) => i !== 1);
      const L = withSpouse.slice(1, 2);
      const segs: DSeg[] = [];
      let left = 0;
      let right = CARD_W;
      let kidsCurR = -Infinity;
      let kidsCurL = Infinity;
      if (soloKids.length) {
        // Dzieci z jednym znanym rodzicem: blok wyśrodkowany pod osobą, kreska prosto z jej kafelka.
        const sb = kidsBlock(soloKids);
        const sl = pc - sb.d;
        kidsCurL = sl - H_GAP;
        kidsCurR = sl + sb.w + H_GAP;
        left = Math.min(left, sl);
        right = Math.max(right, sl + sb.w);
        segs.push({ u: { spouseId: null, relation: null, kids: soloKids }, spouseLeft: null, drop: pc, lineDy: 0 });
      }
      const sideR = (kidsCur: number) => {
        let top = CARD_W;
        let kc = kidsCur;
        let kidsMin = Infinity;
        let kidsMax = -Infinity;
        const out: DSeg[] = [];
        R.forEach((u, j) => {
          const kb = kidsBlock(u.kids);
          let drop: number | null = null;
          let sl: number;
          if (kb.w > 0) {
            const kl = Math.max(kc, top + half - kb.d);
            drop = kl + kb.d;
            sl = drop + half;
            kidsMin = Math.min(kidsMin, kl);
            kidsMax = kl + kb.w;
            kc = kidsMax + H_GAP;
          } else {
            sl = top + SPOUSE_GAP;
          }
          top = sl + CARD_W;
          out.push({ u, spouseLeft: sl, drop, lineDy: lineDy(j) });
        });
        return { out, edge: top, kidsMin, kidsMax };
      };
      const sideL = (kidsCur: number) => {
        let top = 0;
        let kc = kidsCur;
        let kidsMin = Infinity;
        let kidsMax = -Infinity;
        const out: DSeg[] = [];
        L.forEach((u, j) => {
          const kb = kidsBlock(u.kids);
          let drop: number | null = null;
          let sl: number;
          if (kb.w > 0) {
            const kl = Math.min(kc - kb.w, top - half - kb.d);
            drop = kl + kb.d;
            sl = drop - half - CARD_W;
            kidsMax = Math.max(kidsMax, kl + kb.w);
            kidsMin = kl;
            kc = kl - H_GAP;
          } else {
            sl = top - SPOUSE_GAP - CARD_W;
          }
          top = sl;
          out.push({ u, spouseLeft: sl, drop, lineDy: lineDy(j) });
        });
        return { out, edge: top, kidsMin, kidsMax };
      };
      let r = sideR(kidsCurR);
      let l = sideL(kidsCurL);
      // Bez dzieci pod osobą bloki z lewej i prawej mogłyby na siebie najechać: wtedy rozdzielamy je pod środkiem osoby.
      if (!soloKids.length && l.kidsMax + H_GAP > r.kidsMin) {
        r = sideR(pc + H_GAP / 2);
        l = sideL(pc - H_GAP / 2);
      }
      segs.push(...r.out, ...l.out);
      left = Math.min(left, l.edge, ...[l.kidsMin, r.kidsMin].filter(Number.isFinite));
      right = Math.max(right, r.edge, ...[l.kidsMax, r.kidsMax].filter(Number.isFinite));
      return {
        left,
        right,
        rsLeft: null,
        rightCenter: null,
        lsLeft: null,
        leftCenter: null,
        anchor: pc,
        segs,
      };
    };

    const measureD = (n: DNode): number => {
      const g = nodeGeom(n);
      return g.right - g.left;
    };

    // Dzieci pod punktem zejścia `dropX`: lewa krawędź bloku = dropX - d (patrz kidsBlock).
    const placeKids = (kids: DNode[], dropX: number, depth: number) => {
      let cl = dropX - kidsBlock(kids).d;
      for (const kid of kids) {
        placeD(kid, cl, depth);
        cl += measureD(kid) + H_GAP;
      }
    };

    const placeD = (n: DNode, blockLeft: number, depth: number): number => {
      const g = nodeGeom(n);
      const personX = blockLeft - g.left;
      const y = depth * DY;
      const role: NodeRole = n.id === focalId ? 'focal' : depth === 0 ? 'ancestor' : 'descendant';
      pos.set(n.id, { card: this.cards.get(n.id)!, x: personX, y, role });

      if (g.segs) {
        for (const s of g.segs) {
          const sp = s.u.spouseId;
          if (sp && s.spouseLeft !== null) {
            pos.set(sp, { card: this.cards.get(sp)!, x: personX + s.spouseLeft, y, role: 'spouse' });
            if (s.lineDy) pairLineDy.set([n.id, sp].sort().join('|'), s.lineDy);
          }
          if (s.drop !== null) {
            const dropX = personX + s.drop;
            for (const k of s.u.kids) kidParents.set(k.id, { p1: n.id, p2: sp, dropX, dropDy: s.lineDy });
            placeKids(s.u.kids, dropX, depth + 1);
          }
        }
      }
      if (n.right) {
        if (n.right.spouseId && g.rsLeft !== null) {
          const rsX = personX + g.rsLeft;
          pos.set(n.right.spouseId, { card: this.cards.get(n.right.spouseId)!, x: rsX, y, role: 'spouse' });
        }
        if (g.rightCenter !== null) {
          const dropX = personX + g.rightCenter;
          for (const k of n.right.kids) kidParents.set(k.id, { p1: n.id, p2: n.right.spouseId, dropX, dropDy: 0 });
          placeKids(n.right.kids, dropX, depth + 1);
        }
      }
      if (n.left) {
        if (n.left.spouseId && g.lsLeft !== null) {
          const lsX = personX + g.lsLeft;
          pos.set(n.left.spouseId, { card: this.cards.get(n.left.spouseId)!, x: lsX, y, role: 'spouse' });
        }
        if (g.leftCenter !== null) {
          const dropX = personX + g.leftCenter;
          for (const k of n.left.kids) kidParents.set(k.id, { p1: n.id, p2: n.left.spouseId, dropX, dropDy: 0 });
          placeKids(n.left.kids, dropX, depth + 1);
        }
      }
      return personX + CARD_W / 2;
    };

    let forestLeft = 0;
    for (const root of roots) {
      placeD(root, forestLeft, 0);
      forestLeft += measureD(root) + H_GAP;
    }

    /* ----- 2. pedigree przodków (para = jednostka, pokolenia rozsuwane) ----- */
    const placedBefore = new Set<string>(pos.keys());
    const aVisited = new Set<string>(placedBefore);
    const buildAnc = (personId: string): ACouple | null => {
      const rel = this.parents.get(personId);
      const fId = this.known(rel?.fatherId) && !aVisited.has(rel!.fatherId!) ? rel!.fatherId! : null;
      const mId = this.known(rel?.motherId) && !aVisited.has(rel!.motherId!) ? rel!.motherId! : null;
      if (!fId && !mId) return null;
      if (fId) aVisited.add(fId);
      if (mId) aVisited.add(mId);
      return {
        fatherId: fId,
        motherId: mId,
        fatherUp: fId ? buildAnc(fId) : null,
        motherUp: mId ? buildAnc(mId) : null,
      };
    };

    const measureA = (c: ACouple): number => {
      const coupleW = this.coupleWidth(!!c.fatherId && !!c.motherId);
      const fW = c.fatherUp ? measureA(c.fatherUp) : 0;
      const mW = c.motherUp ? measureA(c.motherUp) : 0;
      const above = fW + mW + (fW > 0 && mW > 0 ? H_GAP : 0);
      return Math.max(coupleW, above);
    };

    const placeA = (c: ACouple, blockLeft: number, depth: number): void => {
      const coupleW = this.coupleWidth(!!c.fatherId && !!c.motherId);
      const w = measureA(c);
      const centerX = blockLeft + w / 2;
      const y = -depth * DY;
      if (c.fatherId && c.motherId) {
        const fx = centerX - coupleW / 2;
        pos.set(c.fatherId, { card: this.cards.get(c.fatherId)!, x: fx, y, role: 'ancestor' });
        pos.set(c.motherId, {
          card: this.cards.get(c.motherId)!,
          x: fx + CARD_W + SPOUSE_GAP,
          y,
          role: 'ancestor',
        });
      } else {
        const only = (c.fatherId ?? c.motherId)!;
        pos.set(only, { card: this.cards.get(only)!, x: centerX - CARD_W / 2, y, role: 'ancestor' });
      }
      const fW = c.fatherUp ? measureA(c.fatherUp) : 0;
      const mW = c.motherUp ? measureA(c.motherUp) : 0;
      const above = fW + mW + (fW > 0 && mW > 0 ? H_GAP : 0);
      const aboveLeft = centerX - above / 2;
      if (c.fatherUp) placeA(c.fatherUp, aboveLeft, depth + 1);
      if (c.motherUp) placeA(c.motherUp, aboveLeft + fW + (fW > 0 && mW > 0 ? H_GAP : 0), depth + 1);
    };

    // Kotwica: nad parą rodziców focal-a kładziemy przodków ojca (lewo) i matki (prawo).
    const fNode = fatherId ? pos.get(fatherId) : undefined;
    const mNode = motherId ? pos.get(motherId) : undefined;
    if (fNode || mNode) {
      const anchorCenter = fNode && mNode
        ? (fNode.x + CARD_W / 2 + mNode.x + CARD_W / 2) / 2
        : ((fNode ?? mNode)!.x + CARD_W / 2);
      const patCouple = fatherId ? buildAnc(fatherId) : null;
      const matCouple = motherId ? buildAnc(motherId) : null;
      const patW = patCouple ? measureA(patCouple) : 0;
      const matW = matCouple ? measureA(matCouple) : 0;
      // Bloki w kolejności osób na osi X (matka z drugiego związku ojca stoi PO LEWEJ od niego, wtedy jej przodkowie też idą na lewo).
      const pat = { couple: patCouple, w: patW, node: fNode };
      const mat = { couple: matCouple, w: matW, node: mNode };
      const [a, b] = fNode && mNode && mNode.x < fNode.x ? [mat, pat] : [pat, mat];
      // Rodzice focal-a DALEKO od siebie (np. ojciec z dwoma związkami: matka stoi za blokiem dzieci z pierwszego związku): każdy blok przodków nad SWOIM dzieckiem, a gdyby się nałożyły, rozsuwamy je po równo. Rodzice obok siebie (zwykła para): oba bloki ciasno obok siebie, wyśrodkowane nad parą.
      const farApart = !!fNode && !!mNode && Math.abs(fNode.x - mNode.x) > CARD_W + 3 * SPOUSE_GAP;
      if (farApart) {
        let aLeft = a.node!.x + CARD_W / 2 - a.w / 2;
        let bLeft = b.node!.x + CARD_W / 2 - b.w / 2;
        const overlap = a.couple && b.couple ? aLeft + a.w + H_GAP - bLeft : 0;
        if (overlap > 0) {
          aLeft -= overlap / 2;
          bLeft += overlap / 2;
        }
        if (a.couple) placeA(a.couple, aLeft, 1);
        if (b.couple) placeA(b.couple, bLeft, 1);
      } else {
        const gap = a.w > 0 && b.w > 0 ? H_GAP : 0;
        const aboveLeft = anchorCenter - (a.w + b.w + gap) / 2;
        if (a.couple) placeA(a.couple, aboveLeft, 1);
        if (b.couple) placeA(b.couple, aboveLeft + a.w + gap, 1);
      }
    } else {
      // Fallback (focal bez rodziców): pedigree focal-a (gdyby jakieś były).
      const c = buildAnc(focalId);
      if (c) {
        const fn = pos.get(focalId)!;
        placeA(c, fn.x + CARD_W / 2 - measureA(c) / 2, 1);
      }
    }

    /* --------------------------------- linki --------------------------------- */
    const links: TreeLink[] = [];
    const cx = (n: PositionedNode) => n.x + CARD_W / 2;

    // Łączniki dziecko → rodzice. Grupujemy po parze rodziców. Dzieci z lasu potomków schodzą z punktu zaplanowanego w layoucie (środek bloku dzieci; przy wielu związkach to punkt na kolorowej linii pary tuż obok małżonka). Bez planu: rodzice OBOK siebie → środek linii pary, DALEKO → punkt na linii nad środkiem dzieci. Pojedynczy rodzic → spod niego.
    const families = new Map<
      string,
      { aId: string | null; bId: string | null; dropX: number | null; dropDy: number; kids: PositionedNode[] }
    >();
    for (const [childId, c] of pos) {
      // Najpierw las (zna każde umieszczone dziecko), potem fallback na bundle (strona pedigree).
      const fp = kidParents.get(childId);
      const rel = this.parents.get(childId);
      const p1 = fp ? fp.p1 : rel?.fatherId ?? null;
      const p2 = fp ? fp.p2 : rel?.motherId ?? null;
      const aId = p1 && pos.has(p1) ? p1 : null;
      const bId = p2 && pos.has(p2) ? p2 : null;
      if (!aId && !bId) continue;
      const key = [aId ?? '', bId ?? ''].sort().join('|'); // kolejność rodziców bez znaczenia
      let g = families.get(key);
      if (!g) {
        g = { aId, bId, dropX: fp && aId && bId ? fp.dropX : null, dropDy: fp && aId && bId ? fp.dropDy : 0, kids: [] };
        families.set(key, g);
      }
      g.kids.push(c);
    }
    for (const g of families.values()) {
      const a = g.aId ? pos.get(g.aId) : undefined;
      const b = g.bId ? pos.get(g.bId) : undefined;
      let x2: number;
      let y2: number;
      if (a && b) {
        y2 = Math.min(a.y, b.y) + CARD_H / 2 + g.dropDy; // wysokość linii pary
        if (g.dropX !== null) {
          x2 = g.dropX; // punkt z layoutu, zawsze na linii pary
        } else if (Math.abs(a.x - b.x) <= CARD_W + 3 * SPOUSE_GAP) {
          x2 = (cx(a) + cx(b)) / 2; // para obok siebie → środek pary
        } else {
          const kc = (Math.min(...g.kids.map(cx)) + Math.max(...g.kids.map(cx))) / 2;
          x2 = kc; // para daleko → punkt na linii nad środkiem dzieci
        }
      } else {
        const p = (a ?? b)!;
        x2 = cx(p);
        y2 = p.y + CARD_H;
      }
      for (const c of g.kids) links.push({ x1: cx(c), y1: c.y, x2, y2, kind: 'parent' });
    }

    // Linie par: ciągłe, kolor wg typu związku. Po jednej dla KAŻDEGO związku osoby.
    const spouseSeen = new Set<string>();
    for (const [id] of pos) {
      for (const u of this.unions.get(id) ?? []) {
        if (!u.spouseId || !pos.has(u.spouseId) || !pos.has(id)) continue;
        const key = [id, u.spouseId].sort().join('|');
        if (spouseSeen.has(key)) continue;
        spouseSeen.add(key);
        const a = pos.get(id)!;
        const b = pos.get(u.spouseId)!;
        const left = a.x <= b.x ? a : b;
        const right = a.x <= b.x ? b : a;
        const dy = pairLineDy.get(key) ?? 0;
        links.push({
          x1: left.x + CARD_W,
          y1: left.y + CARD_H / 2 + dy,
          x2: right.x,
          y2: right.y + CARD_H / 2 + dy,
          kind: 'spouse',
          relation: u.relation ?? 'married',
        });
      }
    }

    /* ------------------------- placeholdery „+ Ojciec/Matka" ------------------------- */
    const placeholders: PlaceholderNode[] = [];
    const PH_GAP = 8;
    const PH_W = (CARD_W - PH_GAP) / 2;
    const PH_H = 44;
    const PH_DY = 64;
    for (const [id, node] of pos) {
      // Tylko linia krwi, bez wżenionych małżonków (ich drzewo i tak ukryte).
      if (node.role === 'spouse') continue;
      if (node.card.hasParents) continue;
      const y = node.y - PH_DY;
      placeholders.push(
        { x: node.x, y, w: PH_W, h: PH_H, slot: 'father', forId: id, forName: node.card.name },
        { x: node.x + PH_W + PH_GAP, y, w: PH_W, h: PH_H, slot: 'mother', forId: id, forName: node.card.name },
      );
      links.push({
        x1: node.x + CARD_W / 2,
        y1: node.y,
        x2: node.x + CARD_W / 2,
        y2: y + PH_H,
        kind: 'placeholder',
      });
    }

    /* ------------------------------- normalizacja ------------------------------- */
    const nodes = [...pos.values()];
    const allX = [
      ...nodes.map((n) => n.x),
      ...nodes.map((n) => n.x + CARD_W),
      ...placeholders.map((p) => p.x),
      ...placeholders.map((p) => p.x + p.w),
    ];
    const allY = [
      ...nodes.map((n) => n.y),
      ...nodes.map((n) => n.y + CARD_H),
      ...placeholders.map((p) => p.y),
      ...placeholders.map((p) => p.y + p.h),
    ];
    const minX = Math.min(...allX);
    const maxX = Math.max(...allX);
    const minY = Math.min(...allY);
    const maxY = Math.max(...allY);
    const offX = MARGIN - minX;
    const offY = MARGIN - minY;
    for (const n of nodes) {
      n.x += offX;
      n.y += offY;
    }
    for (const ph of placeholders) {
      ph.x += offX;
      ph.y += offY;
    }
    for (const l of links) {
      l.x1 += offX;
      l.y1 += offY;
      l.x2 += offX;
      l.y2 += offY;
    }

    return {
      nodes,
      links,
      placeholders,
      width: maxX - minX + MARGIN * 2,
      height: maxY - minY + MARGIN * 2,
    };
  }
}
