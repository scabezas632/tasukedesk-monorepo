import { describe, expect, it } from 'vitest';
import { avatarSrc } from '../agent-avatar';

const AGENT = '0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';

describe('the address of an agent’s image', () => {
  it('goes through the BFF, at the size asked for and the version of the image', () => {
    expect(avatarSrc(AGENT, { version: 3, url64: 'x', url256: 'y' }, 64)).toBe(`/api/agents/${AGENT}/avatar?size=64&v=3`);
    expect(avatarSrc(AGENT, { version: 7, url64: 'x', url256: 'y' }, 256)).toBe(`/api/agents/${AGENT}/avatar?size=256&v=7`);
  });

  it('is none without an image, also from an API that does not send the field yet', () => {
    expect(avatarSrc(AGENT, null, 64)).toBeUndefined();
    expect(avatarSrc(AGENT, undefined, 64)).toBeUndefined();
  });

  it('never builds an address from an id or a version that is not one', () => {
    expect(avatarSrc('../../me', { version: 3, url64: '', url256: '' }, 64)).toBeUndefined();
    expect(avatarSrc(AGENT, { version: 0, url64: '', url256: '' }, 64)).toBeUndefined();
    expect(avatarSrc(AGENT, { version: 1.5, url64: '', url256: '' }, 64)).toBeUndefined();
  });
});
