import { Body, Controller, Get, HttpCode, Param, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { StreamableFile } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { academyCourseSchema, academyLearningPathSchema, academySchema, academySectionSchema, articleLanguageQuerySchema, foundArticleListSchema, searchArticlesRequestSchema } from '@tasuke/contracts';
import type { Academy, AcademyCourse, AcademyLearningPath, AcademySection, ArticleLanguageQuery, FoundArticleList, SearchArticlesRequest } from '@tasuke/contracts';
import { z } from 'zod';
import { AllowsPortalSession, ContactAuthGuard, CurrentContact } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { ContactActor } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { PortalAddress } from '../../../shared/infrastructure/http/portal-address.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetAcademy, GetAcademySection, SearchAcademy } from '../../application/customer-academy.js';
import { GetCustomerCourse, ReadCustomerCourseImage } from '../../application/customer-courses.js';
import { GetCustomerLearningPath } from '../../application/customer-learning-paths.js';
import { ARTICLE_IMAGE_CONTENT_TYPE } from '../../application/ports/article-images.js';
import { articleImageResponse } from './article-image.response.js';
import type { HeaderSink } from './article-image.response.js';
import { academyArticle, academyArticles, academyCourse, academyCourseSummary, academyLearningPath, academyLearningPathSummary } from './completion.views.js';

const placePath = z.object({ id: z.string().min(1).max(100) });
type PlacePath = z.infer<typeof placePath>;
const courseImagePath = placePath.extend({ imageId: z.string().min(1).max(100) });
type CourseImagePath = z.infer<typeof courseImagePath>;

/** The academy as a customer goes through it (ADR-0170 §2, §8), under `/v1/me`: what is published in their product, or in any product of their group, in the `language` they read or else in the original one (ADR-0172 §2). It asks nothing of the suggestions. */
@Controller({ path: 'me', version: '1' })
@UseGuards(ContactAuthGuard)
@AllowsPortalSession()
export class CustomerAcademyController {
  constructor(
    private readonly getAcademy: GetAcademy,
    private readonly getSection: GetAcademySection,
    private readonly searchAcademy: SearchAcademy,
    private readonly getCourse: GetCustomerCourse,
    private readonly readImage: ReadCustomerCourseImage,
    private readonly getLearningPath: GetCustomerLearningPath,
  ) {}

  /**
   * What the customer finds when they open the academy: its name, if the product gave it one, its courses, with how far they are in each, the one they go on with, whole, its sections with
   * something to read, its paths of courses, how many certificates they have, and whether they see the progress of their company.
   */
  @Get('academy')
  @ApiOk(academySchema)
  @ApiProblems(401, 403, 422, 500, 503)
  async home(@Query({ schema: articleLanguageQuerySchema }) { language }: ArticleLanguageQuery, @CurrentContact() actor: ContactActor, @PortalAddress() portal: string | undefined): Promise<Academy> {
    const { courses, current, learningPaths, sections, ...rest } = await this.getAcademy.execute({ actor, language });
    return {
      ...rest,
      courses: courses.map(academyCourseSummary),
      learningPaths: learningPaths.map(academyLearningPathSummary),
      current: current === null ? null : academyCourse(current, portal),
      sections: sections.map(({ first, ...section }) => ({ ...section, first: [...first] })),
    };
  }

  /** One of those sections whole, with the topics inside it. 404 `ACADEMY_SECTION_NOT_FOUND` for any other, one that has nothing to read now included. */
  @Get('academy/sections/:id')
  @ApiOk(academySectionSchema)
  @ApiProblems(401, 403, 404, 422, 500, 503)
  async section(@Param({ schema: placePath }) path: PlacePath, @Query({ schema: articleLanguageQuerySchema }) { language }: ArticleLanguageQuery, @CurrentContact() actor: ContactActor): Promise<AcademySection> {
    const { articles, topics, ...section } = orProblem(await this.getSection.execute({ actor, sectionId: path.id, language }));
    return { ...section, articles: academyArticles(articles), topics: topics.map(({ articles: inside, ...topic }) => ({ ...topic, articles: academyArticles(inside) })) };
  }

  /** A course the customer goes through (ADR-0170 §5): the articles they read now of it, in its order, with the ones they completed, and the exam it ends with. 404 `COURSE_NOT_FOUND` for any other, one that has nothing to read now included. */
  @Get('courses/:id')
  @ApiOk(academyCourseSchema)
  @ApiProblems(401, 403, 404, 422, 500, 503)
  async course(@Param({ schema: placePath }) path: PlacePath, @Query({ schema: articleLanguageQuerySchema }) { language }: ArticleLanguageQuery, @CurrentContact() actor: ContactActor, @PortalAddress() portal: string | undefined): Promise<AcademyCourse> {
    return academyCourse(orProblem(await this.getCourse.execute({ actor, courseId: path.id, language })), portal);
  }

  /** The image that was uploaded for a course the customer reads (ADR-0182 §2), as WebP, while it is the one the course has. Anything else is the same 404 `ARTICLE_IMAGE_NOT_FOUND`: who shows the course draws its automatic one. */
  @Get('courses/:id/images/:imageId')
  @ApiResponse({ status: 200, description: 'The image, as WebP', content: { [ARTICLE_IMAGE_CONTENT_TYPE]: { schema: { type: 'string', format: 'binary' } } } })
  @ApiProblems(401, 403, 404, 422, 500, 503)
  async courseImage(@Param({ schema: courseImagePath }) path: CourseImagePath, @CurrentContact() actor: ContactActor, @Res({ passthrough: true }) response: HeaderSink): Promise<StreamableFile> {
    return articleImageResponse(orProblem(await this.readImage.execute({ actor, courseId: path.id, imageId: path.imageId })), response);
  }

  /** A path of courses (ADR-0177 §3): the courses the customer sees in it, in its order, and how far they are. 404 `LEARNING_PATH_NOT_FOUND` for any other, one with no course to take now included. */
  @Get('learning-paths/:id')
  @ApiOk(academyLearningPathSchema)
  @ApiProblems(401, 403, 404, 422, 500, 503)
  async learningPath(@Param({ schema: placePath }) path: PlacePath, @Query({ schema: articleLanguageQuerySchema }) { language }: ArticleLanguageQuery, @CurrentContact() actor: ContactActor, @PortalAddress() portal: string | undefined): Promise<AcademyLearningPath> {
    return academyLearningPath(orProblem(await this.getLearningPath.execute({ actor, learningPathId: path.id, language })), portal);
  }

  /**
   * At most twenty published articles that say what the customer looks for, the ones that say the most of it first, each with a piece of it that says so and, when it is its video that does,
   * the moment. And at most three courses that say it of themselves (ADR-0187). The last word may be half written. It changes nothing. What they write travels in the body: it is neither kept, nor logged, nor searched for in the database.
   */
  @Post('article-search')
  @HttpCode(200)
  @ApiOk(foundArticleListSchema)
  @ApiProblems(400, 401, 403, 422, 500, 503)
  async search(@Body({ schema: searchArticlesRequestSchema }) { q, language }: SearchArticlesRequest, @CurrentContact() actor: ContactActor): Promise<FoundArticleList> {
    const { courses, articles } = await this.searchAcademy.execute({ actor, text: q, language });
    return {
      items: articles.map(({ excerpt, moment, topic, step, ...article }) => ({
        ...academyArticle(article),
        excerpt: [...excerpt],
        moment: moment === null ? null : { ...moment, excerpt: [...moment.excerpt] },
        topic,
        step,
      })),
      courses: courses.map(({ marked, ...course }) => ({ ...academyCourseSummary(course), marked: { title: [...marked.title], description: [...marked.description] } })),
    };
  }
}
