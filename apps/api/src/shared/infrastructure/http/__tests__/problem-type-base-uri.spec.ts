import { describe, expect, it } from 'vitest';
import { readProblemTypeBaseUri } from '../problem-type-base-uri.js';

/** The namespace of the Problem Details `type` URIs (errors-and-results). ADR-0052 §2: derived from PUBLIC_URL when it is not set itself. */
describe('PROBLEM_TYPE_BASE_URI', () => {
  it('is the variable without its trailing slashes', () => {
    expect(readProblemTypeBaseUri({ PROBLEM_TYPE_BASE_URI: 'https://api.example.com/problems//' })).toBe('https://api.example.com/problems');
  });

  it('is <PUBLIC_URL>/problems when only PUBLIC_URL is set, and the variable wins when both are', () => {
    expect(readProblemTypeBaseUri({ PUBLIC_URL: 'https://desk.example.com/' })).toBe('https://desk.example.com/problems');
    expect(readProblemTypeBaseUri({ PUBLIC_URL: 'https://desk.example.com', PROBLEM_TYPE_BASE_URI: 'https://api.example.com/problems' })).toBe('https://api.example.com/problems');
  });

  it('keeps the local default when neither is set', () => {
    expect(readProblemTypeBaseUri({})).toBe('http://localhost:3000/problems');
  });
});
