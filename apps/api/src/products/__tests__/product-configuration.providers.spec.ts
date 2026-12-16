import type { FactoryProvider, Provider } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { McpActionsDelegationSwitch } from '../../installation/application/mcp-actions-delegation.js';
import { PRODUCT_CONFIGURATION_PROVIDERS } from '../product-configuration.providers.js';
import { MCP_ACTIONS_DELEGATION, MCP_CONTENT_DELEGATION } from '../products.tokens.js';

const factoryOf = (token: symbol, providers: readonly Provider[]): FactoryProvider => {
  const found = providers.find((provider) => typeof provider === 'object' && 'provide' in provider && provider.provide === token);
  if (found === undefined || !('useFactory' in found)) throw new Error('not a factory provider');
  return found;
};

/** ADR-0153 §5: the actions switch of a product reads the delegation of the actions, never the one of the content. */
describe('the product configuration providers', () => {
  it('binds MCP_ACTIONS_DELEGATION to the installation actions delegation switch', () => {
    const provider = factoryOf(MCP_ACTIONS_DELEGATION, PRODUCT_CONFIGURATION_PROVIDERS);
    const actions = new McpActionsDelegationSwitch({ mcpActionsDelegation: () => Promise.resolve(undefined) });

    expect(provider.inject).toEqual([McpActionsDelegationSwitch]);
    expect(provider.useFactory(actions)).toBe(actions);
  });

  it('keeps the content delegation on its own token', () => {
    expect(factoryOf(MCP_CONTENT_DELEGATION, PRODUCT_CONFIGURATION_PROVIDERS).inject).not.toContain(McpActionsDelegationSwitch);
  });
});
