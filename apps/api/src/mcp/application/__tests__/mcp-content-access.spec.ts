import { describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import type { McpClientId } from '../../../installation/application/mcp-client.js';
import { NO_MCP_CONTENT } from '../../../shared/kernel/mcp-content.js';
import type { McpContentFlags } from '../../../shared/kernel/mcp-content.js';
import { MCP_CONTENT_SWITCH_READS_AT_ONCE, McpContentAccess } from '../mcp-content-access.js';
import type { McpClientContentPermissions, ProductMcpContentSwitches } from '../ports/mcp-content-permissions.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const OTHER = '00000000-0000-7000-8000-0000000000b2';

/** The first key of each kind: the permission of the client, as the organization keeps it. */
class FakeClientPermissions implements McpClientContentPermissions {
  constructor(private readonly allowed: Partial<Record<McpClientId, McpContentFlags>>) {}
  contentAllowed(client: McpClientId): Promise<McpContentFlags> {
    return Promise.resolve(this.allowed[client] ?? NO_MCP_CONTENT);
  }
}

/** The second key: the switches of the product. */
class FakeProductSwitches implements ProductMcpContentSwitches {
  readonly asked: string[] = [];
  /** The most reads that were open at once. */
  inFlight = 0;
  private open = 0;
  constructor(
    private readonly on: Record<string, McpContentFlags>,
    /** The products whose read fails. */
    private readonly failing: readonly string[] = [],
  ) {}
  async contentOf(productId: string): Promise<McpContentFlags> {
    this.asked.push(productId);
    this.open += 1;
    this.inFlight = Math.max(this.inFlight, this.open);
    await Promise.resolve();
    this.open -= 1;
    if (this.failing.includes(productId)) throw new Error('the products context did not answer');
    return this.on[productId] ?? NO_MCP_CONTENT;
  }
}

/** ADR-0104 §2, §7: a kind of ticket content reaches a client only with its two keys on: the client's permission AND the product's switch. */
describe('which kinds of ticket content an MCP client may receive for a product', () => {
  const access = (clients: Partial<Record<McpClientId, McpContentFlags>>, products: Record<string, McpContentFlags>) => new McpContentAccess(new FakeClientPermissions(clients), new FakeProductSwitches(products));

  it('is nothing while neither key is on', async () => {
    expect(await access({}, {}).kindsFor('claude', PRODUCT)).toEqual([]);
  });

  it('treats attachments (ADR-0157 §1) as one more kind with its own two keys, and never lets it open another kind or be opened by one', async () => {
    const attachmentsOnly = access({ claude: { ...NO_MCP_CONTENT, attachments: true } }, { [PRODUCT]: { ...NO_MCP_CONTENT, attachments: true, conversation: true, internalNotes: true } });
    expect(await attachmentsOnly.kindsFor('claude', PRODUCT)).toEqual(['attachments']);
    expect(await attachmentsOnly.kindsInAnyOf('claude', [PRODUCT])).toEqual(['attachments']);
    expect(await attachmentsOnly.productsAllowing('claude', [PRODUCT], 'conversation')).toEqual([]);
    expect(await attachmentsOnly.productsAllowing('claude', [PRODUCT], 'attachments')).toEqual([PRODUCT]);

    const withoutSwitch = access({ claude: { ...NO_MCP_CONTENT, attachments: true, conversation: true } }, { [PRODUCT]: { ...NO_MCP_CONTENT, conversation: true } });
    expect(await withoutSwitch.kindsFor('claude', PRODUCT)).toEqual(['conversation']);

    const withoutPermission = access({ claude: { ...NO_MCP_CONTENT, conversation: true } }, { [PRODUCT]: { ...NO_MCP_CONTENT, conversation: true, attachments: true } });
    expect(await withoutPermission.kindsFor('claude', PRODUCT)).toEqual(['conversation']);
    expect(await withoutPermission.allows('claude', PRODUCT, 'attachments')).toBe(false);
  });

  it('is each kind whose two keys are on, and only those: turning one on never turns on another', async () => {
    const both = access(
      { claude: { ...NO_MCP_CONTENT, conversation: true, internalNotes: true, ticketData: true } },
      { [PRODUCT]: { ...NO_MCP_CONTENT, internalNotes: true, escalationDialogue: true, ticketData: true } },
    );

    expect(await both.kindsFor('claude', PRODUCT)).toEqual(['internalNotes', 'ticketData']);
    expect(await both.allows('claude', PRODUCT, 'internalNotes')).toBe(true);
    expect(await both.allows('claude', PRODUCT, 'conversation')).toBe(false); // the product did not turn it on
    expect(await both.allows('claude', PRODUCT, 'escalationDialogue')).toBe(false); // the client has no permission for it
  });

  it('keeps clients and products apart: a permission of one client and a switch of one product reach nothing else', async () => {
    const one = access({ slackbot: { ...NO_MCP_CONTENT, conversation: true } }, { [PRODUCT]: { ...NO_MCP_CONTENT, conversation: true } });

    expect(await one.kindsFor('slackbot', PRODUCT)).toEqual(['conversation']);
    expect(await one.kindsFor('claude', PRODUCT)).toEqual([]);
    expect(await one.kindsFor('slackbot', OTHER)).toEqual([]);
  });

  it('is nothing for a ticket without a product (triage), without asking for any switch', async () => {
    const products = new FakeProductSwitches({});
    const triage = new McpContentAccess(new FakeClientPermissions({ claude: { conversation: true, internalNotes: true, escalationDialogue: true, ticketData: true, attachments: true } }), products);

    expect(await triage.kindsFor('claude', null)).toEqual([]);
    expect(products.asked).toEqual([]);
  });

  it('asks no product while the client has no permission at all', async () => {
    const products = new FakeProductSwitches({ [PRODUCT]: { conversation: true, internalNotes: true, escalationDialogue: true, ticketData: true, attachments: true } });

    expect(await new McpContentAccess(new FakeClientPermissions({}), products).kindsFor('claude', PRODUCT)).toEqual([]);
    expect(products.asked).toEqual([]);
  });

  describe('for the list of tools (ADR-0104 §5, «Visibilidad en tools/list»)', () => {
    const THIRD = '00000000-0000-7000-8000-0000000000b3';

    it('is each kind the client may receive that at least one of the products turned on: the same kind needs both keys', async () => {
      const some = access(
        { claude: { ...NO_MCP_CONTENT, conversation: true, internalNotes: true } },
        { [PRODUCT]: { ...NO_MCP_CONTENT, internalNotes: true }, [OTHER]: { ...NO_MCP_CONTENT, escalationDialogue: true } },
      );

      expect(await some.kindsInAnyOf('claude', [OTHER, PRODUCT])).toEqual(['internalNotes']);
      expect(await some.kindsInAnyOf('claude', [OTHER])).toEqual([]); // the product turned on a kind the client may not receive
      expect(await some.kindsInAnyOf('slackbot', [PRODUCT, OTHER])).toEqual([]);
      expect(await some.kindsInAnyOf('claude', [])).toEqual([]);
    });

    it('asks each product once, a batch of them together, and none while the client has no permission', async () => {
      const products = new FakeProductSwitches({ [PRODUCT]: { ...NO_MCP_CONTENT, conversation: true }, [OTHER]: { ...NO_MCP_CONTENT, conversation: true } });
      const one = new McpContentAccess(new FakeClientPermissions({ claude: { ...NO_MCP_CONTENT, conversation: true } }), products);

      expect(await one.kindsInAnyOf('claude', [PRODUCT, PRODUCT, OTHER, THIRD])).toEqual(['conversation']);
      expect(products.asked).toEqual([PRODUCT, OTHER, THIRD]);
      expect(products.inFlight).toBe(3); // asked in parallel, not one after the other
      expect(await new McpContentAccess(new FakeClientPermissions({}), products).kindsInAnyOf('claude', [OTHER])).toEqual([]);
      expect(products.asked).toEqual([PRODUCT, OTHER, THIRD]);
    });

    const many = (n: number): string[] => Array.from({ length: n }, (_, i) => `00000000-0000-7000-8000-${String(100 + i).padStart(12, '0')}`);

    it('asks the products in small batches, never all of them at once, and stops once every kind the client may receive was found', async () => {
      const products = many(12);
      const late = new FakeProductSwitches({ [products[11] as string]: { ...NO_MCP_CONTENT, conversation: true } });
      const early = new FakeProductSwitches({ [products[1] as string]: { ...NO_MCP_CONTENT, conversation: true } });
      const client = new FakeClientPermissions({ claude: { ...NO_MCP_CONTENT, conversation: true } });

      expect(await new McpContentAccess(client, late).kindsInAnyOf('claude', products)).toEqual(['conversation']);
      expect(late.asked).toEqual(products);
      expect(late.inFlight).toBe(MCP_CONTENT_SWITCH_READS_AT_ONCE);
      expect(await new McpContentAccess(client, early).kindsInAnyOf('claude', products)).toEqual(['conversation']);
      expect(early.asked).toEqual(products.slice(0, MCP_CONTENT_SWITCH_READS_AT_ONCE));
    });

    it('counts a product whose switches cannot be read as off: the listing still answers for the others', async () => {
      const products = new FakeProductSwitches({ [OTHER]: { ...NO_MCP_CONTENT, internalNotes: true }, [PRODUCT]: { ...NO_MCP_CONTENT, conversation: true, internalNotes: true } }, [PRODUCT]);
      const one = new McpContentAccess(new FakeClientPermissions({ claude: { ...NO_MCP_CONTENT, conversation: true, internalNotes: true } }), products);

      expect(await one.kindsInAnyOf('claude', [PRODUCT, OTHER])).toEqual(['internalNotes']);
      expect(await one.kindsInAnyOf('claude', [PRODUCT])).toEqual([]);
    });

    it('logs a switch read that failed, with the class of its error only, and never the product or the error text', async () => {
      const products = new FakeProductSwitches({ [OTHER]: { ...NO_MCP_CONTENT, internalNotes: true } }, [PRODUCT]);
      const logger = new FakeAppLogger();
      const one = new McpContentAccess(new FakeClientPermissions({ claude: { ...NO_MCP_CONTENT, internalNotes: true } }), products, logger);

      await one.kindsInAnyOf('claude', [PRODUCT, OTHER]);
      expect(logger.warnings).toEqual([{ event: 'mcp_content_switch_read_failed', fields: { errorName: 'Error' } }]);
      expect(JSON.stringify(logger.lines())).not.toContain(PRODUCT);
    });
  });

  // ADR-0104 §6: the products whose public messages `search_tickets` may match: those where the client may receive the conversation and the product turned it on.
  describe('for a search (ADR-0104 §6)', () => {
    const conversation = { ...NO_MCP_CONTENT, conversation: true };
    const THIRD = '00000000-0000-7000-8000-0000000000b3';

    it('is each product where the kind has both keys, in the order given, without repeats', async () => {
      const products = new FakeProductSwitches({ [PRODUCT]: conversation, [OTHER]: { ...NO_MCP_CONTENT, internalNotes: true }, [THIRD]: conversation });
      const one = new McpContentAccess(new FakeClientPermissions({ claude: conversation }), products);
      expect(await one.productsAllowing('claude', [THIRD, PRODUCT, OTHER, THIRD], 'conversation')).toEqual([THIRD, PRODUCT]);
      expect(products.asked.sort()).toEqual([OTHER, PRODUCT, THIRD].sort());
    });

    it('is none, asking no product, while the client may not receive the kind', async () => {
      const products = new FakeProductSwitches({ [PRODUCT]: conversation });
      expect(await new McpContentAccess(new FakeClientPermissions({ claude: { ...NO_MCP_CONTENT, internalNotes: true } }), products).productsAllowing('claude', [PRODUCT], 'conversation')).toEqual([]);
      expect(products.asked).toEqual([]);
    });

    it('asks the products in small batches and counts one whose switches cannot be read as off (fail closed)', async () => {
      const many = Array.from({ length: MCP_CONTENT_SWITCH_READS_AT_ONCE * 2 + 1 }, (_, i) => `00000000-0000-7000-8000-0000000001${String(i).padStart(2, '0')}`);
      const products = new FakeProductSwitches(Object.fromEntries(many.map((id) => [id, conversation])), [many[0] as string]);
      const found = await new McpContentAccess(new FakeClientPermissions({ claude: conversation }), products).productsAllowing('claude', many, 'conversation');
      expect(found).toEqual(many.slice(1));
      expect(products.inFlight).toBeLessThanOrEqual(MCP_CONTENT_SWITCH_READS_AT_ONCE);
    });

    it('logs a switch read that failed, with the class of its error only', async () => {
      const products = new FakeProductSwitches({ [OTHER]: conversation }, [PRODUCT]);
      const logger = new FakeAppLogger();
      expect(await new McpContentAccess(new FakeClientPermissions({ claude: conversation }), products, logger).productsAllowing('claude', [PRODUCT, OTHER], 'conversation')).toEqual([OTHER]);
      expect(logger.warnings).toEqual([{ event: 'mcp_content_switch_read_failed', fields: { errorName: 'Error' } }]);
    });
  });
});
