import type { PersonCard } from './bundle.js';
import type { Sex } from './sex.js';

/** Kim nowa (lub wskazana) osoba jest dla osoby, przy której ją dodajemy. */
export type RelativeKind = 'father' | 'mother' | 'brother' | 'sister' | 'partner' | 'son' | 'daughter';

/** Dane nowej osoby (minimum: imię lub nazwisko). Daty jako tekst GEDCOM, np. „3 OCT 2026”, „ABT 1890”. */
export interface NewPersonInput {
  treeId: string;
  given?: string | null;
  surname?: string | null;
  sex?: Sex;
  birthDateRaw?: string | null;
  birthPlace?: string | null;
  /** Osoba nie żyje (także bez znanej daty śmierci). */
  deceased?: boolean;
  deathDateRaw?: string | null;
  deathPlace?: string | null;
}

/** Utworzenie osoby, opcjonalnie od razu jako krewnego innej osoby. */
export interface CreatePersonInput extends NewPersonInput {
  relativeOf?: string | null;
  kind?: RelativeKind | null;
  /** Dla syna/córki: drugi rodzic (domyślnie jedyny partner osoby, jeśli ma jednego). */
  otherParentId?: string | null;
}

/** Podpięcie istniejącej osoby jako krewnego. */
export interface LinkRelativeInput {
  kind: RelativeKind;
  relativeId: string;
  otherParentId?: string | null;
}

export interface CreatePersonResult {
  id: string;
}

/** Scalenie: osoba z trasy zostaje, `otherId` jest wchłaniana i trafia do kosza. */
export interface MergeInput {
  otherId: string;
  /** Którego rekordu imię i nazwisko ma być główne (domyślnie tego, który zostaje). */
  primaryNameFrom?: 'keep' | 'other';
}

export interface MergeResultDto {
  keptId: string;
  /** Rzeczy, których nie dało się połączyć automatycznie (np. dwóch różnych ojców). */
  warnings: string[];
}

/** Powód podejrzenia duplikatu. */
export type DuplicateReason = 'sameBirthDate' | 'sameDeathDate' | 'sameBirthYear' | 'sameDeathYear' | 'sameSurname' | 'sharedSpouse' | 'sharedParent' | 'sharedChild';

export interface DuplicatePairDto {
  a: PersonCard;
  b: PersonCard;
  score: number;
  reasons: DuplicateReason[];
}
