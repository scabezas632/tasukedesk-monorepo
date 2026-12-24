import type { ArticleCalloutKind } from '@tasuke/sdk';
import type { IconName } from '../components/ui/icons';

/** The mark of each kind of callout (ADR-0170 §1), in the editor and where the article is read; its word is `dojo.article.callout`. */
export const CALLOUT_ICON: Readonly<Record<ArticleCalloutKind, IconName>> = { NOTE: 'info', TIP: 'lightbulb', WARNING: 'triangle-alert' };
