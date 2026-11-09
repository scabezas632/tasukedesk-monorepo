import { describe } from 'vitest';
import { InMemoryRateLimiter } from '../in-memory-rate-limiter.js';
import { rateLimiterContract } from './rate-limiter.contract.js';

describe('InMemoryRateLimiter', () => rateLimiterContract((clock, options) => Promise.resolve(new InMemoryRateLimiter(clock, { ...options, maxKeys: 100 }))));
