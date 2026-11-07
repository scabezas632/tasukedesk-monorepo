import { isView } from './navigation';

/** ADR-0102 §5.2: where a visit to `/` lands: the agent's initial view when it is one they may see (every agent sees the four views of the queue), else the inbox, without an error. */
export const initialViewPath = (initialView: string | null | undefined): string => (isView(initialView) ? `/${initialView}` : '/inbox');
