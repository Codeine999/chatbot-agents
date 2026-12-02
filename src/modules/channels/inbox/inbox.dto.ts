import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
  blankToUndefined,
  inboxConversationsQueryObject,
} from '../../../shared/inbox/inbox-page';

/** Channels shown together in the dashboard chat page. */
export const INBOX_CHANNELS = ['line', 'facebook'] as const;
export type InboxChannel = (typeof INBOX_CHANNELS)[number];

/** The per-channel room query plus which channel (`all` = every inbox channel). */
export const listAllInboxConversationsQuerySchema = z.preprocess(
  (value) => value ?? {},
  inboxConversationsQueryObject.extend({
    channel: z.preprocess(
      blankToUndefined,
      z.enum(['all', ...INBOX_CHANNELS]).optional(),
    ),
  }),
);

export class ListAllInboxConversationsQueryDto extends createZodDto(
  listAllInboxConversationsQuerySchema,
) {}

export type ListAllInboxConversationsQuery = z.infer<
  typeof listAllInboxConversationsQuerySchema
>;
