import { toChatMessage } from '../../modules/channels/line/line-message.mapper';
import { messageParts } from '../../modules/channels/core/channel-message-parts';
import { pdfFiles } from '../../modules/channels/facebook/facebook.schema';
import { isPdf, safeFileName } from './customer-file';
import { readCapped } from './read-capped';

const lineFile = (fileName: string) =>
  toChatMessage({
    type: 'message',
    message: { type: 'file', id: 'm1', fileName, fileSize: 1234 },
    webhookEventId: 'e1',
    deliveryContext: { isRedelivery: false },
    timestamp: 1,
    source: { type: 'user', userId: 'u1' },
    replyToken: 'r1',
    mode: 'active',
  });

describe('customer PDF files', () => {
  it('keeps a LINE PDF with its name and size, and ignores other files', () => {
    expect(lineFile('ใบเสนอราคา.PDF')).toMatchObject({
      messageType: 'FILE',
      lastMessage: '[file]',
      fileName: 'ใบเสนอราคา.pdf',
      fileSize: 1234,
    });
    expect(lineFile('setup.exe')).toBeNull();
    expect(lineFile('invoice.pdf.html')).toBeNull();
  });

  it('judges the content by its bytes, not its name', () => {
    expect(isPdf(Buffer.from('%PDF-1.7\n'))).toBe(true);
    expect(isPdf(Buffer.from('<html></html>'))).toBe(false);
  });

  it('strips path, control and direction-override characters from names', () => {
    expect(safeFileName('../../a"b\r\n‮c.pdf')).toBe('abc.pdf');
    expect(safeFileName('.pdf')).toBe('file.pdf');
    expect(safeFileName(`${'ก'.repeat(500)}.pdf`)).toHaveLength(154);
  });

  it('takes only PDF attachments from Messenger, named from the URL', () => {
    const attachment = (url: string) => ({ type: 'file', payload: { url } });
    expect(
      pdfFiles([
        attachment('https://cdn.fbsbx.com/v/1_n.pdf/My%20Quote.pdf?sig=1'),
        attachment('https://cdn.fbsbx.com/v/sheet.xlsx?sig=1'),
        { type: 'video', payload: { url: 'https://cdn.fbsbx.com/v/a.pdf' } },
      ]),
    ).toEqual([
      {
        url: 'https://cdn.fbsbx.com/v/1_n.pdf/My%20Quote.pdf?sig=1',
        name: 'My Quote.pdf',
      },
    ]);
  });

  it('stores each file as its own message, with stable ids', () => {
    const file = { url: 'https://cdn.fbsbx.com/a.pdf', name: 'a.pdf' };
    const base = {
      accountId: 'p',
      externalUserId: 'u',
      externalMessageId: 'mid',
      sentAt: 1,
    };
    expect(messageParts({ ...base, text: '', files: [file] })).toEqual([
      { externalMessageId: 'mid', text: '', file },
    ]);
    expect(
      messageParts({ ...base, text: 'ดูไฟล์', files: [file] }).map(
        (part) => part.externalMessageId,
      ),
    ).toEqual(['mid#1', 'mid']);
  });

  it('stops a download past the size cap', async () => {
    await expect(
      readCapped(new Response('x'.repeat(11)), 10, 'file'),
    ).rejects.toThrow('too large');
  });
});
