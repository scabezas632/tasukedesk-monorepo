import { readFile } from 'node:fs/promises';
import { addArticleCaptionsRequestSchema, annulCertificateRequestSchema, answerExamRequestSchema, articleLanguageSchema, articlePlaceSchema, articleStatusSchema, articleVideoQualitySchema, changeGroupAcademyPortalRequestSchema, changeKnowledgeSettingsRequestSchema, createArticleRequestSchema, courseDrawingSchema, courseDrawingVariantSchema, createCourseRequestSchema, examKindSchema, MAX_ACADEMY_NAME, MAX_ACADEMY_URL, MAX_ANNULMENT_REASON, MAX_ARTICLE_IMAGE_BYTES, MAX_ARTICLE_IMAGES, MAX_ARTICLE_SUMMARY, MAX_ARTICLE_TEXT, MAX_ARTICLE_TITLE, MAX_ARTICLE_TOPICS, MAX_ARTICLE_VIDEO_BYTES, MAX_ARTICLE_VIDEO_SECONDS, MAX_CAPTION_CUE_TEXT, MAX_CAPTION_CUES, MAX_CAPTIONS_TEXT, MAX_ATTEMPTS_PER_DAY, MAX_CERTIFICATE_TITLE, MAX_EXAM_QUESTIONS, MAX_OPTION_TEXT, MAX_COURSE_ARTICLES, MAX_COURSE_AUDIENCE, MAX_COURSE_DESCRIPTION, MAX_COURSE_SECTIONS, MAX_COURSE_TITLE, MAX_PATH_COURSES, MAX_QUESTION_OPTIONS, MAX_QUESTION_TEXT, MAX_SCREEN_NAME, MAX_SCREEN_URL, MAX_SIGNATURE_NAME, MAX_SIGNATURE_ROLE, MAX_SUGGESTED_ARTICLES, MAX_PORTAL_ACCOUNT_NAME, MAX_PORTAL_LINK_LABEL, MAX_PORTAL_LINKS, MAX_PORTAL_URL, MAX_PORTAL_WELCOME_TEXT, MAX_PORTAL_WELCOME_TITLE, MIN_QUESTION_OPTIONS, certificateFrameSchema, questionKindSchema, saveExamRequestSchema } from '@tasuke/contracts';
import type { SaveExamRequest } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import * as portal from '../src/knowledge/domain/academy-portal.js';
import { ARTICLE_PARAMETER, MAX_ACADEMY_URL as MAX_KEPT_ACADEMY_URL, PLACE_PARAMETERS } from '../src/knowledge/domain/academy-page.js';
import { LOOSE_SECTION } from '../src/knowledge/application/academy-sections.js';
import { ACADEMY_PORTAL_SCRIPT } from '../src/knowledge/infrastructure/http/academy-portal-page.script.js';
import { MENU_PAGES } from '../src/knowledge/infrastructure/http/academy-portal-place.js';
import * as captions from '../src/knowledge/domain/article-captions.js';
import * as images from '../src/knowledge/domain/article-image.js';
import { ReadingPlace } from '../src/knowledge/domain/article-reading.js';
import { MAX_SUGGESTIONS } from '../src/knowledge/domain/article-suggestions.js';
import * as screens from '../src/knowledge/domain/article-screen.js';
import * as videos from '../src/knowledge/domain/article-video.js';
import * as domain from '../src/knowledge/domain/article.js';
import type { ArticleDraft } from '../src/knowledge/domain/article.js';
import * as designs from '../src/knowledge/domain/certificate-design.js';
import * as certificates from '../src/knowledge/domain/certificate.js';
import * as exams from '../src/knowledge/domain/exam.js';
import type { ExamKind, QuestionKind } from '../src/knowledge/domain/exam.js';
import * as settings from '../src/knowledge/domain/knowledge-settings.js';
import { COURSE_DRAWINGS, COURSE_DRAWING_VARIANTS } from '../src/knowledge/domain/course-image.js';
import * as courses from '../src/knowledge/domain/course.js';
import * as learningPaths from '../src/knowledge/domain/learning-path.js';
import { DefaultDomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/** The wire schemas cannot import the domain, so the limits of an article are written twice (ADR-0170 §1). This is the gate between them. */
describe('the limits of the article contracts are the limits of the domain', () => {
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const productId = '00000000-0000-7000-8000-0000000000aa';
  const topic = (index: number): string => `00000000-0000-7000-8000-${String(index).padStart(12, '0')}`;
  const content = (change: Partial<ArticleDraft>): ArticleDraft => ({ title: 'Uno', summary: '', text: '', topicIds: [], language: 'es', video: null, ...change });

  it('writes the same numbers, states and languages', () => {
    expect([MAX_ARTICLE_TITLE, MAX_ARTICLE_SUMMARY, MAX_ARTICLE_TEXT, MAX_ARTICLE_TOPICS]).toEqual([domain.MAX_ARTICLE_TITLE, domain.MAX_ARTICLE_SUMMARY, domain.MAX_ARTICLE_TEXT, domain.MAX_ARTICLE_TOPICS]);
    expect([MAX_SCREEN_NAME, MAX_SCREEN_URL]).toEqual([screens.MAX_SCREEN_NAME, screens.MAX_SCREEN_URL]);
    expect([MAX_ARTICLE_IMAGES, MAX_ARTICLE_IMAGE_BYTES]).toEqual([domain.MAX_ARTICLE_IMAGES, images.MAX_ARTICLE_IMAGE_BYTES]);
    expect([MAX_ARTICLE_VIDEO_SECONDS, MAX_ARTICLE_VIDEO_BYTES]).toEqual([videos.MAX_ARTICLE_VIDEO_SECONDS, videos.MAX_ARTICLE_VIDEO_BYTES]);
    expect([MAX_CAPTION_CUES, MAX_CAPTION_CUE_TEXT, MAX_CAPTIONS_TEXT]).toEqual([captions.MAX_CAPTION_CUES, captions.MAX_CAPTION_CUE_TEXT, captions.MAX_CAPTIONS_TEXT]);
    expect(articleVideoQualitySchema.options).toEqual([...videos.ARTICLE_VIDEO_QUALITIES]);
    expect([MAX_SUGGESTED_ARTICLES, MAX_ACADEMY_NAME, MAX_ACADEMY_URL]).toEqual([MAX_SUGGESTIONS, settings.MAX_ACADEMY_NAME, MAX_KEPT_ACADEMY_URL]);
    expect(articlePlaceSchema.options).toEqual(Object.values(ReadingPlace));
    expect(articleLanguageSchema.options).toEqual([...domain.ARTICLE_LANGUAGES]);
    expect(articleStatusSchema.options).toEqual(['DRAFT', 'PUBLISHED', 'ARCHIVED'] satisfies domain.ArticleStatus[]);
    expect(articleStatusSchema.options).toEqual(Object.values(courses.CourseStatus));
    expect([MAX_COURSE_TITLE, MAX_COURSE_DESCRIPTION, MAX_COURSE_AUDIENCE, MAX_COURSE_ARTICLES, MAX_COURSE_SECTIONS]).toEqual([courses.MAX_COURSE_TITLE, courses.MAX_COURSE_DESCRIPTION, courses.MAX_COURSE_AUDIENCE, courses.MAX_COURSE_ARTICLES, courses.MAX_COURSE_SECTIONS]);
    expect(courseDrawingSchema.options).toEqual([...COURSE_DRAWINGS]);
    expect(courseDrawingVariantSchema.options).toEqual([...COURSE_DRAWING_VARIANTS]);
    expect(MAX_PATH_COURSES).toBe(learningPaths.MAX_PATH_COURSES);
    expect([MAX_EXAM_QUESTIONS, MAX_QUESTION_TEXT, MIN_QUESTION_OPTIONS, MAX_QUESTION_OPTIONS, MAX_OPTION_TEXT, MAX_ATTEMPTS_PER_DAY]).toEqual([
      exams.MAX_EXAM_QUESTIONS, exams.MAX_QUESTION_TEXT, exams.MIN_QUESTION_OPTIONS, exams.MAX_QUESTION_OPTIONS, exams.MAX_OPTION_TEXT, exams.MAX_ATTEMPTS_PER_DAY,
    ]);
    expect(examKindSchema.options).toEqual(['ARTICLE', 'COURSE'] satisfies ExamKind[]);
    expect(MAX_ANNULMENT_REASON).toBe(certificates.MAX_ANNULMENT_REASON);
    expect([MAX_CERTIFICATE_TITLE, MAX_SIGNATURE_NAME, MAX_SIGNATURE_ROLE]).toEqual([designs.MAX_CERTIFICATE_TITLE, designs.MAX_SIGNATURE_NAME, designs.MAX_SIGNATURE_ROLE]);
    expect(certificateFrameSchema.options).toEqual(Object.values(designs.CertificateFrame));
    const signed = (name: string) => changeKnowledgeSettingsRequestSchema.safeParse({ certificate: { header: 'logo', frame: 'none', medal: true, title: { es: '', en: '' }, signature: { name, role: '' } } }).success;
    expect([signed('x'.repeat(4 * MAX_SIGNATURE_NAME)), signed('x'.repeat(4 * MAX_SIGNATURE_NAME + 1))]).toEqual([true, false]);
    expect(questionKindSchema.options).toEqual(['ONE', 'SEVERAL', 'TRUE_FALSE'] satisfies QuestionKind[]);
  });

  /** An exam with as much as it takes of everything, or one more. */
  const exam = (change: { readonly questions?: number; readonly options?: number; readonly text?: string; readonly option?: string } = {}): Omit<SaveExamRequest, 'expectedVersion'> => ({
    enabled: true,
    passMark: 80,
    attemptsPerDay: 3,
    shuffled: true,
    certificate: false,
    questions: Array.from({ length: change.questions ?? MAX_EXAM_QUESTIONS }, (_, index) => ({
      id: topic(index),
      kind: 'SEVERAL',
      text: change.text ?? 'x'.repeat(MAX_QUESTION_TEXT),
      options: Array.from({ length: change.options ?? MAX_QUESTION_OPTIONS }, (_option, at) => ({ id: topic(1000 + at), text: change.option ?? 'x'.repeat(MAX_OPTION_TEXT), right: true })),
      answer: null,
      reviewArticleId: topic(9999),
    })),
  });

  it.each([
    [{}, true, true],
    [{ text: '😀'.repeat(MAX_QUESTION_TEXT), option: '😀'.repeat(MAX_OPTION_TEXT) }, true, true],
    [{ text: 'x'.repeat(MAX_QUESTION_TEXT + 1) }, true, false],
    [{ option: 'x'.repeat(MAX_OPTION_TEXT + 1) }, true, false],
    [{ options: MIN_QUESTION_OPTIONS - 1 }, true, false],
    [{ options: MAX_QUESTION_OPTIONS + 1 }, false, false],
    [{ questions: MAX_EXAM_QUESTIONS + 1 }, false, false],
  ] as const)('lets the domain judge what an exam asks, up to as many questions and options as it takes (%#)', (change, sent, accepted) => {
    expect(saveExamRequestSchema.safeParse({ ...exam(change), expectedVersion: 0 }).success).toBe(sent);
    expect(exams.Exam.initial({ kind: 'COURSE', id: topic(1), productId }).change(exam(change), ctx).isOk()).toBe(accepted);
  });

  it('takes the longest exam in Spanish, and all its answers, in the body the API reads (Express: 100 KB)', () => {
    const spanish = (length: number): string => 'Según la guía, ¿qué año se publicó la última versión del plano? '.repeat(10).slice(0, length);
    const written = exam({ text: spanish(MAX_QUESTION_TEXT), option: spanish(MAX_OPTION_TEXT) });
    const answers = written.questions.map(({ id, options }) => ({ questionId: id, chosen: options.map((option) => option.id) }));
    expect(answerExamRequestSchema.safeParse({ number: 1, attempt: 1, answers }).success).toBe(true);
    for (const body of [{ ...written, expectedVersion: 1 }, { number: 1, attempt: 1, answers }]) expect(Buffer.byteLength(JSON.stringify(body))).toBeLessThan(100 * 1024);
  });

  it.each([
    [{ title: '😀'.repeat(MAX_COURSE_TITLE) }, true, true],
    [{ title: 'x'.repeat(MAX_COURSE_TITLE + 1) }, true, false],
    [{ description: '😀'.repeat(MAX_COURSE_DESCRIPTION) }, true, true],
    [{ description: 'x'.repeat(MAX_COURSE_DESCRIPTION + 1) }, true, false],
    [{ audience: '😀'.repeat(MAX_COURSE_AUDIENCE) }, true, true],
    [{ audience: 'x'.repeat(MAX_COURSE_AUDIENCE + 1) }, true, false],
    [{ articleIds: Array.from({ length: MAX_COURSE_ARTICLES }, (_, index) => topic(index)) }, true, true],
    [{ articleIds: Array.from({ length: MAX_COURSE_ARTICLES + 1 }, (_, index) => topic(index)) }, false, false],
    [{ sections: Array.from({ length: MAX_COURSE_SECTIONS }, () => ({ title: '😀'.repeat(MAX_COURSE_TITLE), translations: [], articleIds: [] })) }, true, true],
    [{ sections: Array.from({ length: MAX_COURSE_SECTIONS + 1 }, () => ({ title: 'Uno', translations: [], articleIds: [] })) }, false, false],
  ] as const)('lets the domain judge what a course has, up to as many articles as it takes (%#)', (change, sent, accepted) => {
    const draft = { title: 'Uno', description: '', articleIds: [], certificate: false, ...change };
    expect(createCourseRequestSchema.safeParse({ ...draft, productId }).success).toBe(sent);
    expect(courses.Course.create({ productId, content: draft }, ctx).isOk()).toBe(accepted);
  });

  it.each([
    ['😀'.repeat(MAX_ANNULMENT_REASON), true],
    ['x'.repeat(MAX_ANNULMENT_REASON + 1), false],
  ] as const)('lets the domain judge why a certificate is annulled (%#)', (reason, accepted) => {
    expect(annulCertificateRequestSchema.safeParse({ reason }).success).toBe(true);
    const facts = { productId, contactId: topic(1), kind: 'COURSE' as const, subjectId: topic(2), name: 'Ana Pérez', title: 'Uno', academyName: 'Academia', signature: null, examNumber: null, earnedAt: new Date(), earnedOn: '2027-01-03' };
    expect(certificates.Certificate.issue(facts, ctx).unwrap().annul(reason, ctx).isOk()).toBe(accepted);
  });

  /** The API answers which field is too long, so the contract lets through whatever the domain may still accept: a character may take several units on the wire. */
  it.each([
    ['title', 'x'.repeat(MAX_ARTICLE_TITLE), true],
    ['title', '😀'.repeat(MAX_ARTICLE_TITLE), true],
    ['title', 'x'.repeat(MAX_ARTICLE_TITLE + 1), false],
    ['summary', '😀'.repeat(MAX_ARTICLE_SUMMARY), true],
    ['summary', 'x'.repeat(MAX_ARTICLE_SUMMARY + 1), false],
    ['text', '😀'.repeat(MAX_ARTICLE_TEXT), true],
    ['text', 'x'.repeat(MAX_ARTICLE_TEXT + 1), false],
  ] as const)('lets the domain judge the length of the %s', (field, value, accepted) => {
    const draft = content({ [field]: value });
    expect(createArticleRequestSchema.safeParse({ ...draft, productId }).success).toBe(true);
    expect(domain.Article.create({ productId, content: draft }, ctx).isOk()).toBe(accepted);
  });

  it.each([
    [{ academyName: '😀'.repeat(MAX_ACADEMY_NAME) }, true],
    [{ academyName: 'x'.repeat(MAX_ACADEMY_NAME + 1) }, false],
    [{ academyUrl: 'https://app.example.com/'.padEnd(MAX_ACADEMY_URL, 'x') }, true],
    [{ academyUrl: 'https://app.example.com/'.padEnd(MAX_ACADEMY_URL + 1, 'x') }, false],
  ] as const)('lets the domain judge the length of the name and of the address of the academy (%#)', (changes, accepted) => {
    expect(changeKnowledgeSettingsRequestSchema.safeParse(changes).success).toBe(true);
    expect(settings.KnowledgeSettings.initial(productId).change(changes, ctx).isOk()).toBe(accepted);
  });

  it('takes the longest subtitles in Spanish in the body the API reads (Express: 100 KB), and lets the domain judge them (ADR-0179 §5)', () => {
    const each = Math.floor(MAX_CAPTIONS_TEXT / MAX_CAPTION_CUES);
    const line = (index: number) => ({ start: index * 1500, end: index * 1500 + 1500, text: '¿Y qué más dirá después? '.repeat(2).slice(0, each).padEnd(each, 'x') });
    const longest = { cues: Array.from({ length: MAX_CAPTION_CUES }, (_, index) => line(index)) };
    const video = { id: topic(1), productId, duration: MAX_ARTICLE_VIDEO_SECONDS };
    expect(Buffer.byteLength(JSON.stringify(longest))).toBeLessThan(100 * 1024);
    expect([addArticleCaptionsRequestSchema.safeParse(longest).success, captions.newArticleCaptions(video, longest.cues, ctx).isOk()]).toEqual([true, true]);
    const more = [...longest.cues, line(0)];
    expect([addArticleCaptionsRequestSchema.safeParse({ cues: more }).success, captions.newArticleCaptions(video, more, ctx).isOk()]).toEqual([true, false]);
  });

  it('bounds what a portal says as its aggregate does (ADR-0176 §3)', () => {
    expect([MAX_PORTAL_LINKS, MAX_PORTAL_ACCOUNT_NAME, MAX_PORTAL_LINK_LABEL, MAX_PORTAL_WELCOME_TITLE, MAX_PORTAL_WELCOME_TEXT, MAX_PORTAL_URL]).toEqual([
      portal.MAX_PORTAL_LINKS, portal.MAX_PORTAL_ACCOUNT_NAME, portal.MAX_PORTAL_LINK_LABEL, portal.MAX_PORTAL_WELCOME_TITLE, portal.MAX_PORTAL_WELCOME_TEXT, portal.MAX_PORTAL_URL,
    ]);
  });

  const inBoth = (text: string) => ({ es: text, en: '' });
  it.each([
    [{ name: '😀'.repeat(MAX_ACADEMY_NAME) }, true],
    [{ name: 'x'.repeat(MAX_ACADEMY_NAME + 1) }, false],
    [{ accountName: '😀'.repeat(MAX_PORTAL_ACCOUNT_NAME) }, true],
    [{ accountName: 'x'.repeat(MAX_PORTAL_ACCOUNT_NAME + 1) }, false],
    [{ signInUrl: 'https://app.example.com/'.padEnd(MAX_PORTAL_URL, 'x') }, true],
    [{ signInUrl: 'https://app.example.com/'.padEnd(MAX_PORTAL_URL + 1, 'x') }, false],
    [{ welcome: { title: inBoth('😀'.repeat(MAX_PORTAL_WELCOME_TITLE)), text: inBoth('😀'.repeat(MAX_PORTAL_WELCOME_TEXT)) } }, true],
    [{ welcome: { title: inBoth('x'.repeat(MAX_PORTAL_WELCOME_TITLE + 1)), text: inBoth('') } }, false],
    [{ welcome: { title: inBoth(''), text: inBoth('x'.repeat(MAX_PORTAL_WELCOME_TEXT + 1)) } }, false],
    [{ links: [{ label: inBoth('😀'.repeat(MAX_PORTAL_LINK_LABEL)), url: 'https://www.example.com' }] }, true],
    [{ links: [{ label: inBoth('x'.repeat(MAX_PORTAL_LINK_LABEL + 1)), url: 'https://www.example.com' }] }, false],
  ])('lets the domain judge the length of what a portal says (%#)', (changes, accepted) => {
    expect(changeGroupAcademyPortalRequestSchema.safeParse(changes).success).toBe(true);
    expect(portal.AcademyPortal.initial({ groupId: productId }).change(changes, ctx, { domains: [], identified: true }).isOk()).toBe(accepted);
  });

  it('takes the colour of the header of a portal as the domain does (ADR-0183)', () => {
    for (const [headerColor, accepted] of [['#1e3a8a', true], ['#1E3A8A', true], [null, true], ['#fff', false], ['blue', false], ['', false]] as const) {
      expect([headerColor, changeGroupAcademyPortalRequestSchema.safeParse({ headerColor }).success]).toEqual([headerColor, accepted]);
      expect([headerColor, portal.AcademyPortal.initial({ groupId: productId }).change({ headerColor }, ctx, { domains: [], identified: true }).isOk()]).toEqual([headerColor, accepted]);
    }
  });

  it('names what is open in the address of the academy as the academy reads it, and the page of a portal writes it (ADR-0170 §8, ADR-0188)', async () => {
    const place = await readFile(new URL('../../../packages/widget/src/elements/academy-place.ts', import.meta.url), 'utf8');
    const keysOf = (code: string) => /const KEYS = \[([^\]]+)\]/.exec(code)?.[1]?.split(',').map((key) => key.trim().replaceAll("'", ''));
    const names = PLACE_PARAMETERS.map((name) => name.replace('tasuke-', ''));
    expect(keysOf(place)).toEqual(names);
    expect(keysOf(ACADEMY_PORTAL_SCRIPT)).toEqual(names);
    expect(place).toContain('asked.get(`tasuke-${key}`)');
    expect(place).toContain(`const PAGES: readonly string[] = [${MENU_PAGES.map((page) => `'${page}'`).join(', ')}]`);
    expect(place).toContain(`const LOOSE = '${LOOSE_SECTION}';`);
    expect(PLACE_PARAMETERS).toContain(ARTICLE_PARAMETER);
  });

  it('takes as many topics as the domain, and not one more', () => {
    for (const [count, accepted] of [[MAX_ARTICLE_TOPICS, true], [MAX_ARTICLE_TOPICS + 1, false]] as const) {
      const draft = content({ topicIds: Array.from({ length: count }, (_, index) => topic(index)) });
      expect(createArticleRequestSchema.safeParse({ ...draft, productId }).success).toBe(accepted);
      expect(domain.Article.create({ productId, content: draft }, ctx).isOk()).toBe(accepted);
    }
  });
});
