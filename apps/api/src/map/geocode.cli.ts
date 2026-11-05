import 'reflect-metadata';
import { writeFileSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { AppModule } from '../app.module';
import { GeocodeService, type GeocodeItem } from './geocode.service';

/**
 * CLI geokodowania offline. Bootuje kontekst Nest (bez serwera HTTP) i dopasowuje miejsca drzewa do lokalnego zrzutu GeoNames. Nazwy miejsc nie trafiają do żadnej zewnętrznej usługi; z sieci pobiera się tylko pliki zrzutu (raz, ręcznie).
 *
 *   pnpm --filter @rodno/api geocode <nazwa-drzewa> <katalog-geonames> [--dry-run] [--force] [--report=plik.json]
 *
 * Katalog musi zawierać rozpakowane: `countryInfo.txt`, `admin1CodesASCII.txt`, `admin2Codes.txt`, `cities500.txt` oraz pełne pliki krajów (`PL.txt`, `DE.txt`, `US.txt`, ...). Pobranie: https://download.geonames.org/export/dump/ (`PL.zip`, `DE.zip`, `US.zip`, `cities500.zip` + trzy pliki .txt), potem `unzip`.
 *
 * `--dry-run` tylko raportuje. `--force` przelicza też miejsca geokodowane wcześniej z GeoNames; współrzędne wpisane ręcznie (inne `gazetteerSource`) nigdy nie są nadpisywane. Raport JSON (`--report`) zawiera listę niedopasowanych i niejednoznacznych nazw, a więc prywatne dane: trzymaj go poza repo.
 */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const positional = args.filter((a) => !a.startsWith('--'));
  const [treeName, dir] = positional;
  const dryRun = args.includes('--dry-run');
  const force = args.includes('--force');
  const reportPath = args.find((a) => a.startsWith('--report='))?.slice('--report='.length);
  if (!treeName || !dir) {
    console.error('Użycie: geocode <nazwa-drzewa> <katalog-geonames> [--dry-run] [--force] [--report=plik.json]');
    process.exit(1);
  }

  const logger = new Logger('GeocodeCLI');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['log', 'error', 'warn'] });
  try {
    const r = await app.get(GeocodeService).run(treeName, dir, { dryRun, force });
    const total = r.places + r.eventNamesNew;
    const ok = r.matched.place + r.matched.region + r.matched.country;
    const evOk = r.eventsMatched.place + r.eventsMatched.region + r.eventsMatched.country;
    const pct = (a: number, b: number): string => (b ? `${((100 * a) / b).toFixed(1)}%` : '-');
    const line = (it: GeocodeItem): string =>
      `  ${String(it.events).padStart(6)}  ${it.name}${it.match ? `  →  ${it.match.matched} (${it.match.cc}, ${it.match.precision}, ${it.match.via})` : ''}`;

    logger.log(`Drzewo "${r.tree}": ${r.places} miejsc do geokodowania, ${r.eventNamesNew} nowych nazw ze zdarzeń (${r.eventNamesMatchedToPlaces} nazw ze zdarzeń pasuje do istniejących miejsc)`);
    logger.log(`Dopasowano ${ok}/${total} nazw (${pct(ok, total)}): miejscowość ${r.matched.place}, region ${r.matched.region}, kraj ${r.matched.country}; niedopasowane ${r.unmatched}`);
    logger.log(`Zdarzenia: ${evOk}/${evOk + r.eventsUnmatched} (${pct(evOk, evOk + r.eventsUnmatched)}): miejscowość ${r.eventsMatched.place}, region ${r.eventsMatched.region}, kraj ${r.eventsMatched.country}; bez współrzędnych ${r.eventsUnmatched}`);
    logger.log(`Niejednoznaczne (do sprawdzenia, top 30 z ${r.ambiguous.length}):\n${r.ambiguous.slice(0, 30).map(line).join('\n')}`);
    logger.log(`Niedopasowane (top 60 z ${r.unmatchedItems.length}):\n${r.unmatchedItems.slice(0, 60).map(line).join('\n')}`);
    logger.log(dryRun ? 'Tryb --dry-run: nic nie zapisano.' : `Zapisano: zaktualizowano ${r.updated} miejsc, dodano ${r.inserted} nowych, wyczyszczono ${r.cleared} nieaktualnych.`);
    if (reportPath) {
      writeFileSync(reportPath, JSON.stringify(r, null, 2));
      logger.log(`Raport: ${reportPath}`);
    }
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
