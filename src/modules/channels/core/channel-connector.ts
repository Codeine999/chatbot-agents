import type { StoredChannelKind } from '../../../shared/channel/channel-kinds';
import type { ImageMediaType } from '../../../shared/media/image-media-type';

/** A customer photo the platform still hosts; the URL is short-lived. */
export type InboundImage = Readonly<{ url: string }>;

export type DownloadedImage = Readonly<{
  body: Buffer;
  mediaType: ImageMediaType;
}>;

/** A customer PDF the platform still hosts; the URL is short-lived. */
export type InboundFile = Readonly<{ url: string; name: string }>;

/** One customer message, already authenticated and normalized by a connector. */
export type InboundMessage = Readonly<{
  /** Platform account that received it (Facebook page id). */
  accountId: string;
  /** Platform id of the sender (Facebook PSID). */
  externalUserId: string;
  /** Platform message id: the durable dedup key. */
  externalMessageId: string;
  /** Text the chatbot answers. Taps (postback) arrive here as text too. */
  text: string;
  /**
   * Photos sent in this message. The gateway keeps each one for the admin
   * inbox and hands it to staff without a model call, like a LINE photo.
   */
  images?: readonly InboundImage[];
  /**
   * PDF files sent in this message. The gateway keeps each one for staff to
   * download; the bot neither reads nor answers them.
   */
  files?: readonly InboundFile[];
  /**
   * A sticker (Facebook's Like button included). Kept as an image for the
   * inbox, like a photo, but never handed to staff and never answered.
   * Fetched with `fetchImage`.
   */
  sticker?: InboundImage;
  /**
   * Content the chatbot cannot read yet (other files, location, audio). It is
   * stored for staff and the bot stays silent.
   */
  unsupported?: boolean;
  /** Epoch ms from the platform. */
  sentAt: number;
}>;

export type OutboundTarget = Readonly<{
  accountId: string;
  externalUserId: string;
  /**
   * Sent by a person after `replyWindowSec`, within `humanAgentWindowSec`
   * (Facebook: the HUMAN_AGENT message tag). Never set on a bot reply.
   */
  humanAgent?: boolean;
}>;

/** What a platform knows about a customer; every field is best effort. */
export type ContactProfile = Readonly<{
  displayName?: string;
  /** A URL on the platform's CDN; it expires, so it is refreshed, not trusted forever. */
  pictureUrl?: string;
}>;

/** `retryable` failures are tried again; `permanent` ones are recorded and dropped. */
export type SendResult =
  | Readonly<{ ok: true; externalMessageId?: string }>
  | Readonly<{ ok: false; retryable: boolean; code: string }>;

export type WebhookRequest = Readonly<{
  /** Path segment after /webhooks (Facebook: channelKey); absent on the legacy URL. */
  routeKey?: string;
  rawBody?: Buffer | string;
  headers: Readonly<Record<string, string | string[] | undefined>>;
  body: unknown;
}>;

/**
 * Everything a platform needs: verify the webhook, turn its payload into
 * InboundMessages, and send text (and optionally photos) back. Storage, ordering, idempotency,
 * retries, abuse limits, handoff and the chatbot itself live in the gateway.
 */
export interface ChannelConnector {
  readonly kind: StoredChannelKind;
  readonly limits: Readonly<{
    /** Longer replies are split into parts of at most this many characters. */
    maxTextLength: number;
    /** The platform refuses replies this long after the customer's last message. */
    replyWindowSec?: number;
    /**
     * A message a staff member wrote may still be sent this long after the
     * customer's last message, marked `humanAgent` (Facebook: 7 days).
     */
    humanAgentWindowSec?: number;
  }>;
  /** False when the feature flag is off: webhooks answer 404. */
  readonly enabled: boolean;

  /** GET subscription handshake. Returns the challenge to echo, or null. */
  verifyChallenge?(
    query: Readonly<Record<string, unknown>>,
    routeKey?: string,
  ): string | null | Promise<string | null>;
  /** Signature over the exact raw body. */
  verifySignature(request: WebhookRequest): boolean | Promise<boolean>;
  /** Messages worth answering; delivery/read receipts and echoes are dropped. */
  parse(
    body: unknown,
    routeKey?: string,
  ): InboundMessage[] | Promise<InboundMessage[]>;
  /**
   * Company that owns the platform account, or null when the account is not
   * ours. Must never trust a company named by the payload.
   */
  resolveCompany(accountId: string): Promise<string | null>;
  send(target: OutboundTarget, text: string): Promise<SendResult>;
  /**
   * Sends a photo the platform downloads from `url` (public https). A
   * connector without it cannot carry admin photos; they are refused before
   * anything is stored.
   */
  sendImage?(target: OutboundTarget, url: string): Promise<SendResult>;
  /**
   * The bytes of one of `InboundMessage.images` or its `sticker`. Throws when
   * they cannot be fetched or are not an acceptable image. Required of a
   * connector that sets either.
   */
  fetchImage?(image: InboundImage): Promise<DownloadedImage>;
  /**
   * The bytes of one of `InboundMessage.files`, at most
   * MAX_CUSTOMER_FILE_BYTES. Required of a connector that sets `files`.
   */
  fetchFile?(file: InboundFile): Promise<Buffer>;
  /**
   * The customer's name and picture, or null when the platform will not say
   * (missing permission, deleted user, network). Never throws: a profile is
   * a nicety and must not fail a turn.
   */
  fetchProfile?(target: OutboundTarget): Promise<ContactProfile | null>;
}
