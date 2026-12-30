import { automaticDrawing, pictureOfDrawing } from '@tasuke/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../academy.js';
import type { TasukeAcademy } from '../academy.js';
import { held, mount, part, respond, settle, stubApi } from './support.js';

const id = (last: string) => `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b${last}`;
const [COURSE, OTHER, IMAGE] = [id('3a01'), id('3a02'), id('f001')];
const uploaded = { kind: 'UPLOADED', imageId: IMAGE };
const summary = (courseId: string, image: object | null) => ({ id: courseId, title: 'Primeros pasos', description: 'El primer día.', audience: null, image, minutes: 6, language: 'es', articleCount: 3, completedCount: 0, finishedAt: null, exam: null, givesCertificate: false });
const home = (...courses: readonly object[]) => ({ name: null, courses, current: null, sections: [], learningPaths: [], certificateCount: 0, companyProgress: false });
const webp = () => new Response(new Blob(['x'], { type: 'image/webp' }), { status: 200, headers: { 'content-type': 'image/webp' } });

/** ADR-0182 §2: the image that was uploaded for a course, in the place of its drawing. */
describe('the uploaded image of a course', () => {
  let [made, revoked]: [string[], string[]] = [[], []];
  beforeEach(() => {
    [made, revoked] = [[], []];
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      made.push(`blob:${made.length + 1}`);
      return made.at(-1) ?? '';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => void revoked.push(url));
  });
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const of = (courseId: string) => `GET /v1/me/courses/${courseId}/images/${IMAGE}`;
  const academy = async (answer: object, routes: Parameters<typeof stubApi>[0]) => {
    const api = stubApi({ 'GET /v1/me/academy': respond.json(answer), ...routes });
    return { api, element: await mount<TasukeAcademy>('tasuke-academy', { layout: 'cover' }) };
  };
  /** What each course shows: the address of its image, or the ground of its drawing, with `…` while it has nothing on it. */
  const shown = (element: Element) =>
    [...(part(element, 'other-courses')?.querySelectorAll('.course-picture') ?? [])].map((picture) =>
      picture instanceof HTMLImageElement ? picture.getAttribute('src') : `${picture.querySelector('rect')?.getAttribute('fill')}${picture.querySelector('path') === null ? '…' : ''}`,
    );
  const groundOf = (courseId: string) => pictureOfDrawing(automaticDrawing(courseId)).ground;

  it('takes the place of the drawing, and says nothing: the title is beside it', async () => {
    const { element, api } = await academy(home(summary(COURSE, uploaded), summary(OTHER, null)), { [of(COURSE)]: webp });
    expect(shown(element)).toEqual(['blob:1', groundOf(OTHER)]);
    expect(part(element, 'other-courses')?.querySelector('img')?.getAttribute('alt')).toBe('');
    expect(api.calls.filter(({ path }) => path.includes('/images/'))).toHaveLength(1);
  });

  it('leaves its place plain until it arrives, so that no drawing is seen to change', async () => {
    const { answer, waiting } = held();
    const { element } = await academy(home(summary(COURSE, uploaded)), { [of(COURSE)]: answer });
    expect(shown(element)).toEqual([`${groundOf(COURSE)}…`]);
    waiting[0]?.(webp());
    await settle(element);
    expect(shown(element)).toEqual(['blob:1']);
  });

  it('leaves the automatic drawing when it does not come, and is not asked for again and again', async () => {
    const { element, api } = await academy(home(summary(COURSE, uploaded)), { [of(COURSE)]: respond.problem(404, 'ARTICLE_IMAGE_NOT_FOUND') });
    element.requestUpdate();
    await settle(element);
    expect(shown(element)).toEqual([groundOf(COURSE)]);
    expect(api.calls.filter(({ path }) => path.includes('/images/'))).toHaveLength(1);
  });

  it('is let go when the academy leaves the page, and is there again when it comes back', async () => {
    const { element } = await academy(home(summary(COURSE, uploaded)), { [of(COURSE)]: webp });
    element.remove();
    expect(revoked).toEqual(['blob:1']);
    document.body.append(element);
    await settle(element);
    expect(shown(element)).toEqual(['blob:2']);
  });

  it('is let go when it arrives after the academy left', async () => {
    const { answer, waiting } = held();
    const { element } = await academy(home(summary(COURSE, uploaded)), { [of(COURSE)]: answer });
    element.remove();
    waiting[0]?.(webp());
    await settle(element);
    expect(revoked).toEqual(made);
  });
});
