import { describe, expect, it } from 'vitest';
import { withoutQuotedLines } from '../quoted-lines.js';

const ANNOUNCED = 'On Mon, Jan 4, 2027 at 10:00 AM Eva Soto <eva@other.test> wrote:';

/** ADR-0191 §3: what somebody quotes of others, wherever it is, when only what they wrote may be told. */
describe('the lines a text quotes', () => {
  it.each([
    ['under the quote', `${ANNOUNCED}\n> my salary is 1000\n>\n> thanks\n\nI agree`, 'I agree'],
    ['under a quote that nobody announces', '> my salary is 1000\n\nI agree', 'I agree'],
    ['over the quote', `I agree\n\n${ANNOUNCED}\n\n> my salary is 1000`, 'I agree'],
    ['between the lines', 'Hello\n> how much?\nA lot\n  >> since when?\nA year', 'Hello\nA lot\nA year'],
    ['under a line that wraps', 'I agree\nEl lun, 4 ene 2027 a las 10:00, Eva Soto (\neva@other.test) escribió:\n> my salary is 1000\n\nThanks', 'I agree\n\nThanks'],
    ['under a line in another language', 'Dne 4.1.2027 Eva <eva@other.test> napsal(a):\n> my salary is 1000\n\nI agree', 'I agree'],
  ])('go when the answer is %s', (_, text, own) => {
    expect(withoutQuotedLines(text)).toBe(own);
  });

  it.each([
    ['a line that says who wrote it', `I agree\n\n${ANNOUNCED}\nmy salary is 1000\n\nmore of hers`],
    ['the headers of the message', 'I agree\n\n*De:* Eva Soto\n*Enviado el:* lunes, 4 de enero de 2027\n*Para:* Ana\n\nmy salary is 1000'],
    ['the line that programs put over them', 'I agree\n\n-----Original Message-----\nFrom: Eva\nmy salary is 1000'],
  ])('go to the end when nothing marks them, after %s', (_, text) => {
    expect(withoutQuotedLines(text)).toBe('I agree');
  });

  it('are not what the person wrote, though it looks alike', () => {
    for (const own of ['I need this:\n\n- a > b\n- 2 > 1', 'On Monday the client wrote:\nplease call me', 'De: Santiago\nA qué hora llegan', 'Plain', '']) expect(withoutQuotedLines(own)).toBe(own);
  });
});
