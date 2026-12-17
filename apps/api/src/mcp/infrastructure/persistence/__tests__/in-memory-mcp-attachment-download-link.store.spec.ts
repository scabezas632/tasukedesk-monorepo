import { describe } from 'vitest';
import { InMemoryMcpAttachmentDownloadLinkStore } from '../../../../../test/in-memory/in-memory-mcp-attachment-download-links.js';
import { mcpAttachmentDownloadLinkStoreContract } from './mcp-attachment-download-link.store.contract.js';

describe('InMemoryMcpAttachmentDownloadLinkStore', () => {
  let store = new InMemoryMcpAttachmentDownloadLinkStore();
  mcpAttachmentDownloadLinkStoreContract(() =>
    Promise.resolve({
      get store() { return store; },
      reset: () => { store = new InMemoryMcpAttachmentDownloadLinkStore(); return Promise.resolve(); },
    }));
});
