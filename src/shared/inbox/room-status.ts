import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/**
 * Room status of `lineConversation` and `channelConversations` (a plain
 * varchar, no DB enum). Separate from the bot mode, which lives in Redis.
 * - open: the bot (or an admin) is talking with the customer
 * - waiting_admin: an admin was requested; the bot keeps replying
 * - done: an admin marked the chat finished. Otherwise the same as open (the
 *   bot answers as usual); the customer's next message makes it open again
 *   and an admin request makes it waiting_admin
 */
export const ROOM_STATUS = {
  OPEN: 'open',
  WAITING_ADMIN: 'waiting_admin',
  DONE: 'done',
} as const;

export type RoomStatus = (typeof ROOM_STATUS)[keyof typeof ROOM_STATUS];

export const ROOM_STATUSES = Object.values(ROOM_STATUS) as [
  RoomStatus,
  ...RoomStatus[],
];

/**
 * What an admin may set by hand. `waiting_admin` stays with the handoff flow,
 * which also notifies admins.
 */
export const updateRoomStatusSchema = z.object({
  status: z.enum([ROOM_STATUS.OPEN, ROOM_STATUS.DONE]),
});

export class UpdateRoomStatusDto extends createZodDto(updateRoomStatusSchema) {}
