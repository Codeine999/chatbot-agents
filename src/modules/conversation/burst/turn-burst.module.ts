import { Module } from '@nestjs/common';
import { TurnBurstService } from './turn-burst.service';

@Module({
  providers: [TurnBurstService],
  exports: [TurnBurstService],
})
export class TurnBurstModule {}
