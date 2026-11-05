/** Historia zmian: zestawy zmian (jedno żądanie zapisu albo jedna transakcja SQL) i wiersze z różnicami pól. */

export interface HistoryPersonRef {
  id: string;
  name: string;
}

export interface ChangesetDto {
  id: string;
  /** Klucz akcji, np. `individuals.update`, `history.revert`, `sql` (zmiana bezpośrednio w bazie). */
  action: string;
  subjectId: string | null;
  createdAt: string;
  user: { id: string; name: string } | null;
  changeCount: number;
  /** Dla cofnięć/przywróceń: którego zestawu dotyczyło. */
  revertOfId: string | null;
  /** Jeśli ten zestaw cofnięto: id zestawu cofającego. */
  revertedById: string | null;
  /** Osoby, których dotyczy zmiana (do 8). */
  people: HistoryPersonRef[];
}

export interface ChangeFieldDto {
  field: string;
  before: unknown;
  after: unknown;
}

export interface ChangeDto {
  id: string;
  table: string;
  rowId: string;
  /** I = dodanie, U = zmiana, D = usunięcie. */
  op: 'I' | 'U' | 'D';
  summary: string;
  fields: ChangeFieldDto[];
}

export interface ChangesetDetailDto extends ChangesetDto {
  /** Ile zestawów powstało później (tyle cofnie „przywróć stan sprzed”). */
  laterCount: number;
  changes: ChangeDto[];
}
