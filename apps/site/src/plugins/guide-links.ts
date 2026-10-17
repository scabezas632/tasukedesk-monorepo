import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineMdastPlugin, type MdastPluginEntry } from 'satteri';
import { guideByFile, guideRoute, type PublishedGuide } from '../guides';

/** A link that leaves the document: a URL scheme (https:, mailto:), protocol-relative, or site-absolute. */
const EXTERNAL_OR_ABSOLUTE = /^(?:[a-z][a-z\d+.-]*:|\/)/i;

/**
 * The path of `filePath` relative to `docsRoot`, with `/` separators, or `undefined` when the file is
 * not inside `docsRoot` (at any depth).
 */
export function docsRelativePath(docsRoot: string, filePath: string): string | undefined {
  const relative = path.relative(docsRoot, filePath);
  // `..` alone or followed by a separator leaves docsRoot; a name like `..notes.md` does not.
  const leaves = relative === '..' || relative.startsWith(`..${path.sep}`);
  if (leaves || path.isAbsolute(relative)) return undefined;
  return relative.split(path.sep).join('/');
}

/** The published guide stored at `filePath`, if it is inside `docsRoot` (at any depth). */
function guideAt(docsRoot: string, filePath: string): PublishedGuide | undefined {
  const relative = docsRelativePath(docsRoot, filePath);
  return relative === undefined ? undefined : guideByFile(relative);
}

export interface GuideLinksOptions {
  /** Absolute path of the repository's docs/ directory. */
  readonly docsDir: string;
}

/**
 * Markdown (Sätteri mdast) plugin for the guides read from the repository's docs/ directory.
 *
 * The guides are written to be read on GitHub too, so they link to each other, to ADRs and to
 * internal design docs with relative paths. A guide may sit in a subdirectory of docs/ (the pages of a
 * split guide). On the site:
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
    if (!guideAt(docsRoot, filePath)) return null;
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
        const guide = guideAt(docsRoot, targetPath);

        if (guide) {
          ctx.setProperty(node, 'url', `${guideRoute(guide)}${fragment}`);
        } else {
          ctx.replaceNode(node, [...node.children]);
        }
      },
    });
  };
}
