import { z } from 'zod';

/**
 * The page of a list (docs/07 "Rendimiento de consultas"): a limit of 1 to 100 rows (25 when it is not given; a query string is text, so it is read as a number) and the
 * cursor the previous page answered as `nextCursor`, which a client hands back and never builds. Shared by the lists that have no filters of their own to declare here.
 */
export const pageLimitSchema = z.coerce.number().int().min(1).max(100).optional();
export const pageCursorSchema = z.string().min(1).max(200).optional();
