import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ChangesetInterceptor } from './changeset.interceptor';
import { HistoryController } from './history.controller';
import { HistoryService } from './history.service';

/** Globalny, żeby `ChangesetInterceptor` był dostępny w kontrolerach innych modułów. */
@Global()
@Module({
  imports: [AuthModule],
  controllers: [HistoryController],
  providers: [HistoryService, ChangesetInterceptor],
  exports: [HistoryService, ChangesetInterceptor],
})
export class HistoryModule {}
