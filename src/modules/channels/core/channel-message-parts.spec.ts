import { messageParts } from './channel-message-parts';

const base = {
  accountId: 'page',
  externalUserId: 'psid',
  externalMessageId: 'm1',
  sentAt: 1,
};

describe('messageParts', () => {
  it('stores a sticker alone under the platform id', () => {
    const sticker = { url: 'https://x.fbcdn.net/s.png' };
    expect(messageParts({ ...base, text: '', sticker })).toEqual([
      { externalMessageId: 'm1', text: '', sticker },
    ]);
  });

  it('puts a sticker after photos and before the text', () => {
    const sticker = { url: 'https://x.fbcdn.net/s.png' };
    const parts = messageParts({
      ...base,
      text: 'hi',
      images: [{ url: 'https://x.fbcdn.net/p.jpg' }],
      sticker,
    });
    expect(parts.map((part) => part.externalMessageId)).toEqual([
      'm1#1',
      'm1#2',
      'm1',
    ]);
    expect(parts[1]).toMatchObject({ sticker });
    expect(parts[2]).toMatchObject({ text: 'hi' });
  });
});
