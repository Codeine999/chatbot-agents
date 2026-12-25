import { rejectFallbackReply } from './fallback-text';

const asked = 'เด็ก 3 ขวบต้องซื้อตั๋วไหม';

describe('fallback reply filter', () => {
  it.each([
    ['', asked, 'EMPTY'],
    ['ก'.repeat(301), asked, 'TOO_LONG'],
    ['ดูที่ https://example.com นะคะ', asked, 'LINK_OR_CONTACT'],
    ['โทร 081-234-5678 ได้ค่ะ', asked, 'LINK_OR_CONTACT'],
    ['เด็ก 5 ขวบค่ะ', asked, 'NUMBER'],
    ['เด็ก ๕ ขวบค่ะ', asked, 'NUMBER'],
    ['เด็กขึ้นฟรีค่ะ', asked, 'WORD'],
    ['ค่ารถหลายร้อยบาทค่ะ', 'ค่ารถเท่าไร', 'WORD'],
    ['จะรีบตอบกลับนะคะ', asked, 'WORD'],
    ['รอสักครู่นะคะ', asked, 'WORD'],
    ['เดี๋ยวแอดมินตอบให้นะคะ', asked, 'WORD'],
    ['เจ้าหน้าที่จะตอบพรุ่งนี้ค่ะ', asked, 'WORD'],
  ])('rejects "%s"', (reply, message, expected) => {
    expect(rejectFallbackReply(reply, { customerText: [message] })).toBe(
      expected,
    );
  });

  it.each([
    ['เรื่องตั๋วของน้อง 3 ขวบ ส่งให้เจ้าหน้าที่แล้วค่ะ', asked],
    ['เรื่องน้อง ๓ ขวบ ส่งให้แล้วค่ะ', asked],
    ['เรื่องรอบพรุ่งนี้ ส่งให้เจ้าหน้าที่แล้วค่ะ', 'พรุ่งนี้มีรถไหม'],
    ['เรื่องรอบที่ออกเดี๋ยวนี้ ส่งให้แล้วค่ะ', 'มีรถไหม'],
  ])('accepts "%s"', (reply, message) => {
    expect(rejectFallbackReply(reply, { customerText: [message] })).toBeNull();
  });

  it('rejects a copy of the previous reply, spacing aside', () => {
    const reply = 'ส่งให้เจ้าหน้าที่แล้วค่ะ';
    expect(
      rejectFallbackReply(reply, {
        customerText: [asked],
        previousReply: 'ส่งให้เจ้าหน้าที่แล้ว ค่ะ!',
      }),
    ).toBe('REPEATED');
  });
});
