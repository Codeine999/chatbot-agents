import { Injectable } from '@nestjs/common';
import { RuleIntentService } from '../../chatbot/intent/rule-intent.service';
import { RULE_TRUST_CONFIDENCE } from '../../chatbot/intent/utils/route-stages';
import { RichMenuReplyCacheService } from '../../chatbot/menu/rich-menu-reply-cache.service';
import { UserSessionService } from '../../session/user-session.service';

/** Commands the router acts on by the message's own words. */
const COMMANDS: readonly string[] = ['CANCEL', 'REGISTER', 'CONTACT_ADMIN'];

/**
 * Whether a text must be its own turn, decided when it arrives: a menu label,
 * a command, or input of an open registration form. Greetings are not.
 */
@Injectable()
export class TurnStandaloneService {
  constructor(
    private readonly richMenuReplies: RichMenuReplyCacheService,
    private readonly rules: RuleIntentService,
    private readonly sessions: UserSessionService,
  ) {}

  async isStandalone(userId: string, text: string): Promise<boolean> {
    if (this.richMenuReplies.byLabel(text)) return true;
    const rule = this.rules.detect(text);
    if (
      COMMANDS.includes(rule.intent) &&
      rule.confidence >= RULE_TRUST_CONFIDENCE
    )
      return true;
    const session = await this.sessions.get(userId);
    return session?.status === 'ACTIVE' && session.flow === 'REGISTER';
  }
}
