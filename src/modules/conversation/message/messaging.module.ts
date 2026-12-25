import { Module } from '@nestjs/common';
import { ChatbotModule } from '../../chatbot/chatbot.module';
import { MessageProcessorService } from './message-processor.service';
import { PipelineSwitchService } from './pipeline-switch.service';
import { TurnStandaloneService } from '../burst/turn-standalone.service';

@Module({
  imports: [ChatbotModule],
  providers: [
    MessageProcessorService,
    PipelineSwitchService,
    TurnStandaloneService,
  ],
  exports: [
    MessageProcessorService,
    PipelineSwitchService,
    TurnStandaloneService,
  ],
})
export class MessagingModule {}
