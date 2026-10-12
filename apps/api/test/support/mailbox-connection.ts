import { expect } from 'vitest';
import type { FakeGoogle } from './fake-google-server.js';
import type { Headers, ticketingWorld } from './ticketing-world.js';

type World = ReturnType<typeof ticketingWorld>;

/**
 * Registers a mailbox and connects it through the API as an administrator would (ADR-0048 §2): the consent at the fake of Google signs in as the mailbox and
 * comes back with a code. Answers the mailbox id.
 */
export async function connectMailbox(w: World, admin: Headers, google: FakeGoogle, address: string, productId: string | null): Promise<string> {
  const { id } = (await w.as(w.http.post('/v1/mailboxes'), admin).send({ address, productId }).expect(201)).body as { id: string };
  const { authorizationUrl } = (await w.as(w.http.post(`/v1/mailboxes/${id}/connection`), admin).expect(200)).body as { authorizationUrl: string };
  google.consentAs = address;
  const back = new URL((await fetch(authorizationUrl, { redirect: 'manual' })).headers.get('location') ?? '');
  google.consentAs = undefined;
  const answer = { state: back.searchParams.get('state'), code: back.searchParams.get('code') };
  expect((await w.as(w.http.post('/v1/mailbox-connections'), admin).send(answer).expect(200)).body).toEqual({ mailboxId: id });
  return id;
}
