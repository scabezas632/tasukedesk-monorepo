import { describe } from 'vitest';
import { InMemoryProductRepository } from '../../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTeamRepository } from '../../../../../test/in-memory/in-memory-team.repository.js';
import { InMemoryTicketMoveTargetsReader } from '../../../../../test/in-memory/in-memory-ticket-move-targets.reader.js';
import { InMemoryTopicTreeRepository } from '../../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { ticketMoveTargetsReaderContract } from './ticket-move-targets.reader.contract.js';

describe('InMemoryTicketMoveTargetsReader', () =>
  ticketMoveTargetsReaderContract(() => {
    let products = new InMemoryProductRepository();
    let teams = new InMemoryTeamRepository();
    let trees = new InMemoryTopicTreeRepository();
    return Promise.resolve({
      get products() { return products; },
      get teams() { return teams; },
      get trees() { return trees; },
      get reader() { return new InMemoryTicketMoveTargetsReader(products, teams, trees); },
      reset: () => {
        products = new InMemoryProductRepository();
        teams = new InMemoryTeamRepository();
        trees = new InMemoryTopicTreeRepository();
        return Promise.resolve();
      },
    });
  }));
