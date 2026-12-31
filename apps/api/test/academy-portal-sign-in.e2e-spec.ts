import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CreateCompany } from '../src/contacts/application/create-company.js';
import { configurationWorld } from './support/configuration-world.js';
import { captureLogs } from './support/log-capture.js';
import { expectOk } from './support/result.js';
import { admin, SECRET_EMAIL, SECRET_NAME } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const [DOMAIN, SECOND, DESK] = ['academia.example.com', 'aprende.example.com', 'desk.example.com'];
const SIGN_IN = 'https://app.example.com/entrar';
const ARTICLE = '00000000-0000-7000-8000-0000000000f1';
const COURSE = '00000000-0000-7000-8000-0000000000f2';
/** The one that `w.group()` gives its first group. */
const GROUP_ISSUER = 'https://auth.portal-1.example.com';
const OWN_PAGE = { 'Sec-Fetch-Site': 'same-origin' };
const OTHER_SITE = { 'Sec-Fetch-Site': 'cross-site', Origin: 'https://app.example.com' };

/** ADR-0176 §4, §5 through the real app: a customer enters the portal of an academy with the account of their product. */
describe('entering a portal of the academy through the app', () => {
  const world = configurationWorld({ academyPublicUrls: [`https://${DOMAIN}`, `https://${SECOND}`] });
  const { w } = world;
  const logs = captureLogs();
  let boss: Headers;
  let tokens = 0;

  const turn = (changes: object) => w.http.patch(`/v1/knowledge/products/${w.productA}/portal`).set(boss).send(changes).expect(204);
  beforeEach(async () => {
    await Promise.all(['academy_portals', 'portal_returns', 'portal_sessions'].map((name) => w.connection.collection(name).deleteMany({})));
    boss = await world.productAdminOf(w.productA);
    await turn({ domain: DOMAIN, accountName: 'iBuilder', signInUrl: SIGN_IN, on: true });
    logs.start();
  });
  afterEach(() => void vi.restoreAllMocks());

  /** A browser: the cookies it was given, and what it sends. */
  const browser = (host = DOMAIN) => {
    const jar = new Map<string, string>();
    const send = async (method: 'get' | 'post', path: string, headers: Headers = {}, body?: object) => {
      const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
      const asked = w.http[method](path).set({ Host: host, ...headers, ...(cookie === '' ? {} : { Cookie: cookie }) });
      const answer = await (body === undefined ? asked : asked.type('form').send(body));
      for (const line of (answer.headers['set-cookie'] as unknown as string[] | undefined) ?? []) {
        const [, name = '', value = ''] = /^([^=]+)=([^;]*)/.exec(line) ?? [];
        if (value === '') jar.delete(name);
        else jar.set(name, value);
      }
      return answer;
    };
    const press = async (place: Record<string, string> = {}) => {
      const answer = await send('post', '/sign-in', OWN_PAGE, place);
      return { answer, nonce: new URL(answer.headers['location'] ?? '', `https://${host}`).searchParams.get('nonce') ?? '' };
    };
    const finish = (location: string) => send('get', location, { 'Sec-Fetch-Site': 'cross-site' });
    const token = async () => send('post', '/token', OWN_PAGE);
    return { jar, send, press, finish, token };
  };
  /** The page of the product, with the session of a customer: it signs what the portal asked for. */
  const signed = async (nonce: string, claims: Record<string, unknown> = {}): Promise<string> =>
    String((await w.customer({ aud: 'tasuke-portal', nonce, jti: `token-${(tokens += 1)}`, ...claims }))['Authorization']).replace('Bearer ', '');
  /** What another site posts brings none of the cookies of the portal (`SameSite=Lax`). */
  const comeBack = (token: string, host = DOMAIN) => w.http.post('/sign-in/return').set({ Host: host, ...OTHER_SITE }).type('form').send({ token });
  const enter = async (claims: Record<string, unknown> = {}, place: Record<string, string> = {}) => {
    const customer = browser();
    const { nonce } = await customer.press(place);
    const returned = await comeBack(await signed(nonce, claims)).expect(303);
    return { customer, last: await customer.finish(String(returned.headers['location'])) };
  };
  const academyWith = async (customer: ReturnType<typeof browser>, path = '/v1/me/academy', headers: Headers = {}) => {
    const { accessToken } = (await customer.token()).body as { accessToken: string };
    return w.http.get(path).set({ Host: DOMAIN, 'product-key': w.productA, Authorization: `Bearer ${accessToken}`, ...headers });
  };

  it('goes from the button to the academy, as the customer that the widget knows', async () => {
    const widget = await w.customer();
    await w.http.get('/v1/me/academy').set(widget).expect(200);
    const known = await w.connection.collection('contacts').findOne({});

    const customer = browser();
    const { answer, nonce } = await customer.press({ 'tasuke-article': ARTICLE, 'tasuke-course': COURSE, 'tasuke-page': '//evil.example' });
    expect([answer.status, String(answer.headers['location']).split('?')[0]]).toEqual([303, SIGN_IN]);
    expect(answer.headers).toMatchObject({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });

    const returned = await comeBack(await signed(nonce)).expect(303);
    expect(returned.headers['location']).toMatch(/^\/sign-in\/finish\?code=[\w-]{43}$/);
    expect(returned.headers['set-cookie']).toBeUndefined(); // nobody is let in there
    const last = await customer.finish(String(returned.headers['location']));
    expect([last.status, last.headers['location'], [...customer.jar.keys()]]).toEqual([303, `/?tasuke-course=${COURSE}&tasuke-article=${ARTICLE}`, ['__Host-tasuke-session']]);
    for (const line of last.headers['set-cookie'] as unknown as string[]) expect(line).toMatch(/; Path=\/; Secure; HttpOnly; SameSite=Lax; /);

    const token = await customer.token();
    expect([token.status, token.headers['cache-control'], (token.body as { expiresIn: number }).expiresIn]).toEqual([200, 'no-store', 300]);
    expect((await academyWith(customer)).status).toBe(200);
    expect(await w.connection.collection('contacts').countDocuments({})).toBe(1);
    expect(await w.connection.collection('portal_sessions').findOne({})).toMatchObject({ contactId: known?._id, domain: DOMAIN });
  });

  it('shows the welcome to who has not entered, and the academy to who has, with logos of its own address', async () => {
    const image = await sharp({ create: { width: 200, height: 50, channels: 4, background: '#0f766e' } }).png().toBuffer();
    await w.http.put(`/v1/products/${w.productA}/brand/logos/light`).set(boss).attach('file', image, 'logo.png').expect(200);
    const logo = new RegExp(`https://${DOMAIN}(/v1/widget/logos/[^"]+)`);

    const outside = await browser().send('get', `/?tasuke-article=${ARTICLE}&sign-in=failed`);
    expect([outside.status, outside.headers['cache-control'], outside.headers['referrer-policy']]).toEqual([200, 'no-store', 'same-origin']);
    expect(outside.headers['content-security-policy']).toContain("default-src 'none'");
    expect(outside.text).toMatch(new RegExp(`role="alert">No pudimos completar el ingreso[\\s\\S]*name="tasuke-article" value="${ARTICLE}"`));
    expect(outside.text).not.toContain('<tasuke-academy');
    await w.http.get(logo.exec(outside.text)?.[1] ?? '').set('Host', DOMAIN).expect(200).expect('Content-Type', /^image\//);

    const { customer } = await enter();
    const inside = await customer.send('get', '/');
    expect(inside.text).toContain(`<tasuke-academy layout="cover" api-url="https://${DOMAIN}" product-key="${w.productA}" lang="es">`);
    expect(inside.text).not.toMatch(new RegExp(`${SECRET_NAME}|${SECRET_EMAIL}`));
    expect((await browser().send('get', '/', { Cookie: '__Host-tasuke-session=made-up' })).text).toContain('action="/sign-in"');

    const look = (host: string) => w.http.get('/v1/widget/appearance').set({ Host: host, 'product-key': w.productA });
    expect((await look(DOMAIN)).body).toMatchObject({ logo: { light: expect.stringMatching(logo) as unknown } });
    expect(((await look(DESK)).body as { logo: { light: string } }).logo.light).not.toContain(DOMAIN);

    await customer.send('post', '/sign-out', OWN_PAGE);
    expect((await customer.send('get', '/')).text).toContain('Entrar con iBuilder');
  });

  it('works for the page of the portal, which its browser says that comes from its own domain', async () => {
    const { customer } = await enter();
    const { accessToken } = (await customer.token()).body as { accessToken: string };
    const search = (origin: string) =>
      w.http.post('/v1/me/article-search').set({ Host: DOMAIN, Origin: origin, 'product-key': w.productA, Authorization: `Bearer ${accessToken}` }).send({ q: 'clave', language: 'es' });
    await search(`https://${DOMAIN}`).expect(200);
    await search('https://evil.example').expect(403);
  });

  it('opens the academy and nothing else: no ticket, nor what goes beside the request form, nor anything of the team', async () => {
    const { customer } = await enter();
    const { accessToken } = (await customer.token()).body as { accessToken: string };
    const ask = (method: 'get' | 'post', path: string, headers: Headers) => w.http[method](path).set({ Host: DESK, Authorization: `Bearer ${accessToken}`, ...headers });
    const own = { 'product-key': w.productA };
    for (const path of ['/v1/me/academy', '/v1/me/certificates']) await ask('get', path, own).expect(200);
    for (const path of ['/v1/me', '/v1/me/tickets', '/v1/me/topics', '/v1/me/aliases', '/v1/me/form', '/v1/me/bulletins', '/v1/me/attachments/rules', '/v1/tickets/IBU-1', '/v1/agents']) {
      expect((await ask('get', path, own)).status, path).toBe(401);
      expect((await ask('get', path, {})).status, path).toBe(401);
    }
    for (const path of ['/v1/tickets', '/v1/me/article-suggestions', '/v1/me/article-suggestions/shown', '/v1/me/attachments']) expect((await ask('post', path, own).send({})).status, path).toBe(401);
    await ask('get', '/v1/me/academy', { 'product-key': w.productB }).expect(401); // nor the academy of another product
  });

  it('takes neither the token of the widget, nor in the widget that of the portal', async () => {
    const { nonce } = await browser().press();
    expect((await comeBack(await signed(nonce, { aud: 'tasuke-contact' })).expect(303)).headers['location']).toBe('/?sign-in=failed');
    await w.http.get('/v1/me/academy').set({ 'product-key': w.productA, Authorization: `Bearer ${await signed(nonce)}` }).expect(401);
  });

  it('is of no use to who sends the link of their own visit to a customer', async () => {
    const attacker = browser();
    const { nonce } = await attacker.press();
    const returned = await comeBack(await signed(nonce)).expect(303); // the customer pressed it, with a session in the product
    const code = String(returned.headers['location']);
    const customer = browser();
    await customer.press(); // not even with a visit of their own
    expect((await customer.finish(code)).headers['location']).toBe('/?sign-in=failed');
    expect((await attacker.finish(code)).headers['location']).toBe('/?sign-in=failed'); // and the code was used up
    expect([customer.jar.has('__Host-tasuke-session'), await w.connection.collection('portal_sessions').countDocuments({})]).toEqual([false, 0]);
  });

  it('opens one session for who comes back several times at once', async () => {
    const customer = browser();
    const token = await signed((await customer.press()).nonce);
    const returned = await Promise.all([1, 2, 3, 4].map(() => comeBack(token).expect(303)));
    const codes = returned.map(({ headers }) => String(headers['location'])).filter((location) => location !== '/?sign-in=failed');
    expect(codes).toHaveLength(1);
    const Cookie = [...customer.jar].map((pair) => pair.join('=')).join('; ');
    const finished = await Promise.all([1, 2, 3, 4].map(() => w.http.get(codes[0] ?? '').set({ Host: DOMAIN, Cookie })));
    expect(finished.filter(({ headers }) => headers['location'] === '/')).toHaveLength(1);
    expect(await w.connection.collection('portal_sessions').countDocuments({})).toBe(1);
  });

  it('takes a token and a code once, and says why only in the log, which names nobody', async () => {
    const customer = browser();
    const token = await signed((await customer.press()).nonce);
    const code = String((await comeBack(token).expect(303)).headers['location']);
    expect((await comeBack(token).expect(303)).headers['location']).toBe('/?sign-in=failed');
    await customer.finish(code);
    expect((await customer.finish(code)).headers['location']).toBe('/?sign-in=failed');
    for (const body of ['', 'not-a-token', 'x'.repeat(9_000)]) expect((await comeBack(body).expect(303)).headers['location']).toBe('/?sign-in=failed');
    const lines = logs.lines.join('\n');
    for (const reason of ['TOKEN_REPLAYED', 'UNKNOWN_CODE', 'MALFORMED_TOKEN']) expect(lines).toContain(`academy_portal_sign_in_failed reason=${reason}`);
    for (const secret of [token, code.split('=')[1] ?? '?', SECRET_EMAIL, SECRET_NAME]) expect(lines).not.toContain(secret);
    const kept = await w.connection.collection('portal_returns').find({}).toArray();
    expect(kept).toHaveLength(1);
    expect(JSON.stringify(kept)).not.toContain(SECRET_EMAIL); // forgotten with the code
  });

  it('is asked for only by its own page: no other site signs anybody in or out, nor takes a token', async () => {
    const { customer } = await enter();
    for (const path of ['/sign-in', '/sign-out', '/token']) {
      for (const headers of [OTHER_SITE, { 'Sec-Fetch-Site': 'same-site', Origin: 'https://www.example.com' }, {}]) expect((await customer.send('post', path, headers)).status, path).toBe(403);
    }
    expect((await customer.token()).status).toBe(200);
    expect((await customer.send('get', '/sign-in')).status).toBe(404);
  });

  it('ends with «Salir», when the portal is turned off and when the keys change, and its token with it', async () => {
    const out = (await enter()).customer;
    const { accessToken } = (await out.token()).body as { accessToken: string };
    const withToken = () => w.http.get('/v1/me/academy').set({ Host: DOMAIN, 'product-key': w.productA, Authorization: `Bearer ${accessToken}` });
    await withToken().expect(200);
    const cookie = new Map(out.jar);
    expect((await out.send('post', '/sign-out', OWN_PAGE)).headers['location']).toBe('/');
    expect(out.jar.size).toBe(0);
    await withToken().expect(401);
    for (const [name, value] of cookie) out.jar.set(name, value); // the cookie alone does not bring it back
    expect(w.problem(await out.token()).code).toBe('CUSTOMER_AUTHENTICATION_FAILED');

    const off = (await enter()).customer;
    await turn({ on: false });
    expect((await off.token()).status).toBe(401);
    w.clock.advance({ seconds: 1 });
    await turn({ on: true });
    expect((await off.token()).status).toBe(401);

    const changed = (await enter()).customer;
    expect((await changed.token()).status).toBe(200);
    await w.http.put(`/v1/products/${w.productA}/customer-identity`).set(boss).send({ issuer: 'https://new.example.com', jwksUri: 'https://keys.example.com/jwks.json' }).expect(204);
    expect((await changed.token()).status).toBe(401);
    await w.dispatcher.drain();
    await w.http.put(`/v1/products/${w.productA}/customer-identity`).set(boss).send({ issuer: 'https://auth.acme.example.com', jwksUri: 'https://keys.acme.example.com/jwks.json' }).expect(204);
    expect((await changed.token()).status).toBe(401); // the old keys do not bring back whoever they let in before
    expect((await (await enter()).customer.token()).status).toBe(200);
  });

  it('shows the people of the company that the product said, and not those of another that the person moves to', async () => {
    for (const name of ['Acme', 'Beta']) expectOk(await w.app.get(CreateCompany).execute({ actor: admin, name }));
    await w.http.patch(`/v1/knowledge/products/${w.productA}/settings`).set(boss).send({ showsCompanyProgress: true }).expect(204);
    const ana = { sub: 'ana', name: 'Ana', email: 'ana@acme.test' };
    const people = async (customer: ReturnType<typeof browser>) => (await academyWith(customer, '/v1/me/company-progress/people')).status;
    const { customer } = await enter({ ...ana, company: 'Acme', companyScope: true });
    expect(await people(customer)).toBe(200);

    await enter({ ...ana, company: 'Beta' });
    expect(await people(customer)).toBe(403);
    expect((await academyWith(customer)).status).toBe(200); // the rest of the academy is still theirs
  });

  it('is for the customers of a group with its own keys, as the contact that its widget knows', async () => {
    const groupId = await w.group();
    await w.groupAlias(groupId, w.productA, 'Acceso');
    await w.http.patch(`/v1/knowledge/product-groups/${groupId}/portal`).set(world.owner).send({ name: 'Academia', domain: SECOND, accountName: 'iBuilder', signInUrl: SIGN_IN, on: true }).expect(204);
    const { Authorization = '' } = await w.customer({ iss: GROUP_ISSUER });
    await w.http.get('/v1/me/academy').set({ Authorization, 'group-key': groupId }).expect(200);

    const customer = browser(SECOND);
    const { nonce } = await customer.press();
    expect((await comeBack(await signed(nonce), SECOND)).headers['location']).toBe('/?sign-in=failed'); // the keys of one of its products
    const returned = await comeBack(await signed(nonce, { iss: GROUP_ISSUER }), SECOND);
    expect((await customer.finish(String(returned.headers['location']))).headers['location']).toBe('/');
    const { accessToken } = (await customer.token()).body as { accessToken: string };
    const ask = (key: Headers) => w.http.get('/v1/me/academy').set({ Host: SECOND, Authorization: `Bearer ${accessToken}`, ...key });
    await ask({ 'group-key': groupId }).expect(200);
    await ask({ 'product-key': w.productA }).expect(401);
    expect(await w.connection.collection('contacts').countDocuments({ 'groupIdentities.0': { $exists: true } })).toBe(1);
  });

  it('is of its domain: another portal does not take its session, nor has the installation those routes', async () => {
    const { customer } = await enter();
    const elsewhere = browser(SECOND);
    for (const [name, value] of customer.jar) elsewhere.jar.set(name, value);
    expect((await elsewhere.token()).status).toBe(401);
    for (const path of ['/v1/public/academy/token', '/v1/public/academy/sign-in', '/token']) expect((await browser(DESK).send('post', path, OWN_PAGE)).status, path).toBe(404);
    expect((await elsewhere.press()).answer.headers['location']).toBe('/?sign-in=failed'); // no portal is on there
  });

  it('answers so that no browser keeps it, nor another site frames it, when it works and when it does not', async () => {
    const { customer } = await enter();
    const nobody = browser();
    const answers = {
      welcome: await nobody.send('get', '/'), academy: await customer.send('get', '/'), begin: (await nobody.press()).answer, 'another site begins': await browser().send('post', '/sign-in', OTHER_SITE),
      'no token': await comeBack(''), 'no code': await nobody.finish('/sign-in/finish'), leave: await customer.send('post', '/sign-out', OWN_PAGE), 'no portal': await browser(SECOND).send('get', '/'), 'no page': await nobody.send('get', '/otra'),
    };
    for (const [name, { headers }] of Object.entries(answers)) {
      expect(headers['cache-control'], name).toBe('no-store');
      expect(headers['content-security-policy'], name).toContain("frame-ancestors 'none'");
    }
  });

  it('asks who comes too often from one address to wait, with a page, and names nobody', async () => {
    const open = () => w.http.get('/').set('Host', DOMAIN);
    let last = await open();
    for (let asked = 1; asked <= 300 && last.status === 200; asked += 1) last = await open();
    expect([last.status, last.text.includes('Vuelve a intentarlo en unos minutos.'), Number(last.headers['retry-after']) > 0]).toEqual([429, true, true]);
    expect((await browser().press()).answer.status).toBe(429); // one budget for the page and for signing in
    const lines = logs.lines.filter((line) => line.includes('rate_limited'));
    expect(lines[0]).toContain('academy_portal_rate_limited scope=address');
    expect(lines.join()).not.toMatch(/127\.0\.0\.1|::1/);
  });
});
