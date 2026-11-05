import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/** Cytowanie: konkretne miejsce w źródle (nr aktu, strona, link) potwierdzające osobę albo jej zdarzenie, z transkrypcją i skanem z galerii. */
@Entity('citations')
export class Citation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column('uuid')
  treeId: string;

  @Index()
  @Column('uuid')
  sourceId: string;

  /** Osoba (cytowanie ogólne albo przy zdarzeniu osoby). */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  individualId: string | null;

  /** Konkretne zdarzenie (urodzenie, ślub, zgon…). */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  eventId: string | null;

  /** Strona, numer aktu, rok, np. „akt 45/1890” (GEDCOM PAGE). */
  @Column({ type: 'varchar', nullable: true })
  page: string | null;

  /** Transkrypcja lub cytat (GEDCOM DATA TEXT). */
  @Column({ type: 'text', nullable: true })
  text: string | null;

  @Column({ type: 'varchar', nullable: true })
  url: string | null;

  /** Skan aktu z galerii (media). */
  @Column({ type: 'uuid', nullable: true })
  mediaId: string | null;

  /** Wiarygodność 0–3 (GEDCOM QUAY: 3 = źródło pierwotne). */
  @Column({ type: 'smallint', nullable: true })
  quality: number | null;

  @Column({ type: 'int', default: 0 })
  sortOrder: number;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
