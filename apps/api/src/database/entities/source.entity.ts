import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/** Źródło: księga parafialna, akta USC, spis, strona WWW, książka… Proste (spec §12, bez GPS): opis + archiwum i sygnatura; szczegóły (nr aktu, strona, skan) są w cytowaniach. */
@Entity('sources')
@Index(['treeId', 'xref'], { unique: true })
export class Source {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column('uuid')
  treeId: string;

  /** Identyfikator z importu GEDCOM (np. S500012); nowe źródła go nie mają. */
  @Column({ type: 'varchar', nullable: true })
  xref: string | null;

  @Column({ type: 'varchar', nullable: true })
  title: string | null;

  @Column({ type: 'varchar', nullable: true })
  author: string | null;

  /** Notatka / opis (z GEDCOM TEXT). */
  @Column({ type: 'text', nullable: true })
  text: string | null;

  /** Rodzaj: parish, civil, census, military, newspaper, grave, website, book, family, other. */
  @Column({ type: 'varchar', length: 32, nullable: true })
  type: string | null;

  /** Archiwum lub parafia, np. „Archiwum Państwowe w Toruniu”. */
  @Column({ type: 'varchar', nullable: true })
  repository: string | null;

  /** Sygnatura zespołu/jednostki. */
  @Column({ type: 'varchar', nullable: true })
  callNumber: string | null;

  @Column({ type: 'varchar', nullable: true })
  url: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
