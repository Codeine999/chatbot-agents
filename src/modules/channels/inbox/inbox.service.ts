import { Injectable, NotFoundException } from '@nestjs/common';
import type { AuthenticatedAdmin } from '../../../shared/guards/admin-auth.types';
import {
  addInboxRoomCounts,
  compareInboxRooms,
  pageInboxRooms,
} from '../../../shared/inbox/inbox-page';
import { CommerceScopeService } from '../../commerce/commerce-scope.service';
import { ChannelInboxService } from '../core/inbox/channel-inbox.service';
import { LineWebhookService } from '../line/line-webhook.service';
import type { InboxChannel, ListAllInboxConversationsQuery } from './inbox.dto';

type LineRoomRow = Awaited<
  ReturnType<LineWebhookService['findInboxRooms']>
>[number];
type ChannelRoomRow = Awaited<
  ReturnType<ChannelInboxService['findInboxRooms']>
>[number];

/** A stored row with where it came from, before the view is built. */
type InboxRow = { id: string; lastMessageAt: Date } & (
  | { platform: 'line'; row: LineRoomRow }
  | { platform: 'facebook'; row: ChannelRoomRow }
);

/**
 * Room list for the dashboard chat page across LINE (`lineConversation`) and
 * Facebook (`channelConversation`). Each table is read with the same keyset
 * and the rows are merged, so one cursor pages every channel together and
 * filters apply to the whole table, not to what a client has loaded.
 * Items keep each channel's own shape plus `platform`.
 */
@Injectable()
export class InboxService {
  constructor(
    private readonly line: LineWebhookService,
    private readonly channels: ChannelInboxService,
    private readonly scopes: CommerceScopeService,
  ) {}

  async listConversations(
    admin: AuthenticatedAdmin,
    query: ListAllInboxConversationsQuery,
  ) {
    const channel = query.channel ?? 'all';
    const companyId =
      channel === 'line' ? undefined : await this.companyId(admin);
    const sort = compareInboxRooms(query.order);

    const page = await pageInboxRooms(
      query,
      async (waiting, after, take): Promise<InboxRow[]> => {
        const [line, facebook] = await Promise.all([
          channel === 'facebook'
            ? Promise.resolve<LineRoomRow[]>([])
            : this.line.findInboxRooms(query, waiting, after, take),
          companyId === undefined
            ? Promise.resolve<ChannelRoomRow[]>([])
            : this.channels.findInboxRooms(
                companyId,
                'FACEBOOK',
                query,
                waiting,
                after,
                take,
              ),
        ]);
        return [
          ...line.map((row) => ({
            id: row.id,
            lastMessageAt: row.lastMessageAt,
            platform: 'line' as const,
            row,
          })),
          ...facebook.map((row) => ({
            id: row.id,
            lastMessageAt: row.lastMessageAt,
            platform: 'facebook' as const,
            row,
          })),
        ]
          .sort(sort)
          .slice(0, take);
      },
      // One flat list by lastMessageAt: waiting_admin rooms are not pinned.
      { waitingFirst: false },
    );
    return {
      items: await this.toItems(page.items),
      nextCursor: page.nextCursor,
    };
  }

  /** Tab totals: every channel together, then each channel alone. */
  async countConversations(admin: AuthenticatedAdmin) {
    const companyId = await this.companyId(admin);
    const [lineChannels, facebookChannels] = await Promise.all([
      this.line.countInboxRooms(),
      this.channels.countInboxRooms(companyId, 'FACEBOOK'),
    ]);
    return {
      allChannels: addInboxRoomCounts(lineChannels, facebookChannels),
      lineChannels,
      facebookChannels,
    };
  }

  /** One room by id, for a room the admin has open but the list filters out. */
  async getConversation(admin: AuthenticatedAdmin, conversationId: string) {
    const line = await this.line.findInboxRoom(conversationId);
    if (line) {
      const [item] = await this.toItems([
        { ...line, platform: 'line', row: line },
      ]);
      return item;
    }
    const facebook = await this.channels.findInboxRoom(
      await this.companyId(admin),
      'FACEBOOK',
      conversationId,
    );
    if (!facebook) throw new NotFoundException('Conversation not found');
    const [item] = await this.toItems([
      { ...facebook, platform: 'facebook', row: facebook },
    ]);
    return item;
  }

  /** Builds each channel's view (bot mode from Redis) and keeps the order. */
  private async toItems(rows: InboxRow[]) {
    const lineRows = rows.flatMap((item) =>
      item.platform === 'line' ? [item.row] : [],
    );
    const facebookRows = rows.flatMap((item) =>
      item.platform === 'facebook' ? [item.row] : [],
    );
    const [lineItems, facebookItems] = await Promise.all([
      this.line.toInboxItems(lineRows),
      this.channels.toInboxItems('FACEBOOK', facebookRows),
    ]);

    const views = new Map<
      string,
      | ({ platform: 'line' } & (typeof lineItems)[number])
      | ({ platform: 'facebook' } & (typeof facebookItems)[number])
    >();
    for (const item of lineItems)
      views.set(key('line', item.id), { platform: 'line', ...item });
    for (const item of facebookItems)
      views.set(key('facebook', item.id), { platform: 'facebook', ...item });

    return rows.flatMap((item) => {
      const view = views.get(key(item.platform, item.id));
      return view ? [view] : [];
    });
  }

  private async companyId(admin: AuthenticatedAdmin) {
    return (await this.scopes.forAdmin(admin)).companyId;
  }
}

const key = (platform: InboxChannel, id: string) => `${platform}:${id}`;
