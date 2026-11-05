import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { Citation, Event, Individual, Media, Partnership, Source } from '../database/entities';
import { CitationsController, SourcesController } from './sources.controller';
import { SourcesService } from './sources.service';

@Module({
  imports: [TypeOrmModule.forFeature([Source, Citation, Event, Individual, Partnership, Media]), AuthModule],
  controllers: [SourcesController, CitationsController],
  providers: [SourcesService],
})
export class SourcesModule {}
