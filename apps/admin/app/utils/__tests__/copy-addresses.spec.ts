import { describe, expect, it } from 'vitest';
import { addToCopyDraft, copyDraftRequest, effectiveCopies, parseCopyAddresses, removeFromCopyDraft } from '../copy-addresses';

const base = [{ address: 'bob@acme.example.com', displayName: 'Bob' }, { address: 'old@acme.example.com', awaitingFirstReply: true as const }];

describe('parsing the addresses typed to copy someone (ADR-0141 §3, §4)', () => {
  it('reads one address, or several separated by comma, trimmed, in lower case and without repeats', () => {
    expect(parseCopyAddresses(' Ana@Acme.example.com ')).toEqual({ addresses: ['ana@acme.example.com'], invalid: false });
    expect(parseCopyAddresses('a@x.example.com, b@x.example.com,,A@X.example.com')).toEqual({ addresses: ['a@x.example.com', 'b@x.example.com'], invalid: false });
  });

  it('reads nothing from an empty field', () => {
    expect(parseCopyAddresses('  , ')).toEqual({ addresses: [], invalid: false });
  });

  it('flags the whole entry when any piece is not an address, so nothing is sent', () => {
    expect(parseCopyAddresses('a@x.example.com, nope').invalid).toBe(true);
    expect(parseCopyAddresses('a b@x.example.com').invalid).toBe(true);
    expect(parseCopyAddresses('a@x').invalid).toBe(true);
    expect(parseCopyAddresses(`${'a'.repeat(250)}@x.example.com`).invalid).toBe(true);
  });
});

describe('the copy changes of a reply being written (ADR-0141 §3)', () => {
  const empty = { add: [], remove: [] };

  it('adds an address that is not in copy yet, once, and ignores one that already is', () => {
    const draft = addToCopyDraft(addToCopyDraft(empty, base, ['new@x.example.com', 'bob@acme.example.com']), base, ['new@x.example.com']);
    expect(draft).toEqual({ add: ['new@x.example.com'], remove: [] });
  });

  it('removes an address of the ticket as a removal, and one added here by forgetting it', () => {
    const added = addToCopyDraft(empty, base, ['new@x.example.com']);
    expect(removeFromCopyDraft(added, base, 'new@x.example.com')).toEqual(empty);
    expect(removeFromCopyDraft(empty, base, 'bob@acme.example.com')).toEqual({ add: [], remove: ['bob@acme.example.com'] });
  });

  it('adding back an address removed here cancels the removal', () => {
    const removed = removeFromCopyDraft(empty, base, 'bob@acme.example.com');
    expect(addToCopyDraft(removed, base, ['bob@acme.example.com'])).toEqual(empty);
  });

  it('shows the copy as the reply will leave it, and sends only what changed', () => {
    const draft = addToCopyDraft(removeFromCopyDraft(empty, base, 'bob@acme.example.com'), base, ['new@x.example.com']);
    expect(effectiveCopies(base, draft).map((copy) => copy.address)).toEqual(['old@acme.example.com', 'new@x.example.com']);
    expect(copyDraftRequest(draft)).toEqual({ add: ['new@x.example.com'], remove: ['bob@acme.example.com'] });
    expect(copyDraftRequest(empty)).toBeUndefined();
    expect(copyDraftRequest({ add: ['a@x.example.com'], remove: [] })).toEqual({ add: ['a@x.example.com'] });
  });
});
