import { z } from 'zod';

/** An id in a path: any text up to a bound. What is not the id of a dashboard the caller sees, or of one of its cards, is a 404, never repeated. */
export const pathId = z.string().min(1).max(100);

/** A plain JSON copy, dates as ISO text. The response schemas are strict, so the shapes cannot drift apart unnoticed. */
export const toWire = <T>(view: unknown): T => JSON.parse(JSON.stringify(view)) as T;
