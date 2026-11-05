import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { GeocodeService } from './geocode.service';
import { MapController } from './map.controller';
import { MapService } from './map.service';

/** Mapa rodzinna (GET /map) i geokodowanie offline miejsc z GeoNames (CLI `map/geocode.cli.ts`). */
@Module({
  imports: [AuthModule],
  controllers: [MapController],
  providers: [MapService, GeocodeService],
})
export class MapModule {}
