import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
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
import { AuthModule } from '../auth/auth.module';
import { IndividualsController } from './individuals.controller';
import { MediaController } from './media.controller';
import { EventsController } from './events.controller';
import { IndividualsService } from './individuals.service';
import { GraphService } from './graph.service';
import { DuplicatesController } from './duplicates.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Individual,
      ParentChild,
      Partnership,
      Event,
      EventParticipant,
      Media,
      MediaTag,
      Place,
      User,
    ]),
    AuthModule,
  ],
  controllers: [IndividualsController, MediaController, EventsController, DuplicatesController],
  providers: [IndividualsService, GraphService],
  exports: [IndividualsService, GraphService],
})
export class IndividualsModule {}
