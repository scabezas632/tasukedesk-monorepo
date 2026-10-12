import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineMdastPlugin, type MdastPluginEntry } from 'satteri';
import { guideByFile, guideRoute } from '../guides';

/** A link that leaves the document: a URL scheme (https:, mailto:), protocol-relative, or site-absolute. */
const EXTERNAL_OR_ABSOLUTE = /^(?:[a-z][a-z\d+.-]*:|\/)/i;

export interface GuideLinksOptions {
  /** Absolute path of the repository's docs/ directory. */
  readonly docsDir: string;
}

/**
 * Markdown (Sätteri mdast) plugin for the guides read from the repository's docs/ directory.
 *
 * The guides are written to be read on GitHub too, so they link to each other, to ADRs and to
 * internal design docs with relative paths. On the site:
 * - a link to another published guide becomes its site route, keeping the `#fragment`;
 * - a link to anything that is not published (ADRs, design docs, files outside docs/) keeps its
 *   text but loses the link, so the site never ships a broken or internal link;
 * - the leading `# NN — Title` heading is dropped, because Starlight renders the frontmatter
 *   title as the page heading.
 * Same-page fragments and external URLs are left as they are.
 */
export function guideLinks({ docsDir }: GuideLinksOptions): MdastPluginEntry {
  const docsRoot = path.resolve(docsDir);

  return ({ fileURL }) => {
    if (!fileURL) return null;
    const filePath = fileURLToPath(fileURL);
    if (path.dirname(filePath) !== docsRoot || !guideByFile(path.basename(filePath))) return null;
    const fileDir = path.dirname(filePath);

    return defineMdastPlugin({
      name: 'tasuke-guide-links',
      heading(node, ctx) {
        if (node.depth === 1 && ctx.indexOf(node) === 0 && ctx.parent(node).type === 'root') ctx.removeNode(node);
      },
      link(node, ctx) {
        const href = node.url;
        if (href === '' || href.startsWith('#') || EXTERNAL_OR_ABSOLUTE.test(href)) return;

        const hashAt = href.indexOf('#');
        const target = hashAt === -1 ? href : href.slice(0, hashAt);
        const fragment = hashAt === -1 ? '' : href.slice(hashAt);
        const targetPath = path.resolve(fileDir, decodeURIComponent(target));
        const guide = path.dirname(targetPath) === docsRoot ? guideByFile(path.basename(targetPath)) : undefined;

        if (guide) {
          ctx.setProperty(node, 'url', `${guideRoute(guide)}${fragment}`);
        } else {
          ctx.replaceNode(node, [...node.children]);
        }
      },
    });
  };
}
