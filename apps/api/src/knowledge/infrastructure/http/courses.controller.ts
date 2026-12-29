import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import {
  changeCourseRequestSchema,
  completerListSchema,
  createCourseRequestSchema,
  courseCreatedSchema,
  courseListSchema,
  courseSavedSchema,
  courseSchema,
  listCompletersQuerySchema,
  listCoursesQuerySchema,
  saveCourseRequestSchema,
} from '@tasuke/contracts';
import type {
  ChangeCourseRequest,
  CompleterList,
  CreateCourseRequest,
  Course,
  CourseCreated,
  CourseList,
  CourseSaved,
  ListCompletersQuery,
  ListCoursesQuery,
  SaveCourseRequest,
} from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetCourse, ListCourses, ListCourseCompleters } from '../../application/course-reading.js';
import { ArchiveCourse, ChangeCourse, CreateCourse, PublishCourse, RestoreCourse } from '../../application/course-writing.js';
import { completerList } from './completion.views.js';

/** The id of a course in the address: any text up to a bound; what is not an id is a 404, the same as an id that does not exist. */
const coursePath = z.object({ id: z.string().min(1).max(100) });
type CoursePath = z.infer<typeof coursePath>;

/** The courses of a product, for its editors (ADR-0170 §5, §9). Agents only: never a customer token nor a product API key. To anybody else of the team a course does not exist. */
@Controller({ path: 'knowledge/courses', version: '1' })
@UseGuards(AgentAuthGuard)
export class CoursesController {
  constructor(
    private readonly listCourses: ListCourses,
    private readonly getCourse: GetCourse,
    private readonly createCourse: CreateCourse,
    private readonly changeCourse: ChangeCourse,
    private readonly publishCourse: PublishCourse,
    private readonly archiveCourse: ArchiveCourse,
    private readonly restoreCourse: RestoreCourse,
    private readonly listCompleters: ListCourseCompleters,
  ) {}

  /** The courses of a product, archived ones included, the last changed first, with how many people finished each. */
  @Get()
  @ApiOk(courseListSchema)
  @ApiProblems(401, 403, 422, 500)
  async list(@Query({ schema: listCoursesQuerySchema }) query: ListCoursesQuery, @CurrentActor() actor: AgentActorRef): Promise<CourseList> {
    const items = orProblem(await this.listCourses.execute({ actor, productId: query.productId }));
    return { items: items.map((item) => ({ ...item, languages: [...item.languages], articleIds: [...item.articleIds], updatedAt: item.updatedAt.toISOString() })) };
  }

  /** A new draft. It needs a title only. 422 `INVALID_COURSE` names the field: its articles are of the same product, and not archived. 409 `COURSE_LIMIT_REACHED`. */
  @Post()
  @ApiOk(courseCreatedSchema, { status: 201, description: 'The draft was created' })
  @ApiProblems(401, 403, 409, 422, 500)
  async create(@Body({ schema: createCourseRequestSchema }) { productId, ...content }: CreateCourseRequest, @CurrentActor() actor: AgentActorRef): Promise<CourseCreated> {
    const { courseId, version } = orProblem(await this.createCourse.execute({ actor, productId, content }));
    return { id: courseId, version };
  }

  @Get(':id')
  @ApiOk(courseSchema)
  @ApiProblems(401, 403, 404, 500)
  async read(@Param({ schema: coursePath }) path: CoursePath, @CurrentActor() actor: AgentActorRef): Promise<Course> {
    const { articleIds, translations, sections, updatedAt, ...view } = orProblem(await this.getCourse.execute({ actor, courseId: path.id }));
    const parts = sections.map((section) => ({ title: section.title, translations: [...section.translations], articleIds: [...section.articleIds] }));
    return { ...view, articleIds: [...articleIds], translations: [...translations], sections: parts, updatedAt: updatedAt.toISOString() };
  }

  /**
   * Changes the whole course. The customers see it at once in a published one, which keeps a description and an article they read (422). Whoever finished it keeps it finished, and whoever had
   * completed all that is left in it finishes it, a moment after. 409 `CONCURRENT_MODIFICATION` when somebody changed it since `expectedVersion`.
   */
  @Put(':id')
  @ApiOk(courseSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async change(@Param({ schema: coursePath }) path: CoursePath, @Body({ schema: saveCourseRequestSchema }) { expectedVersion, ...content }: SaveCourseRequest, @CurrentActor() actor: AgentActorRef): Promise<CourseSaved> {
    return orProblem(await this.changeCourse.execute({ actor, courseId: path.id, expectedVersion, content }));
  }

  /** Shows the course to the customers. 422 `INVALID_COURSE` names what is missing: a description, or an article they read now (`NONE_PUBLISHED`). */
  @Post(':id/publish')
  @HttpCode(200)
  @ApiOk(courseSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async publish(@Param({ schema: coursePath }) path: CoursePath, @Body({ schema: changeCourseRequestSchema }) body: ChangeCourseRequest, @CurrentActor() actor: AgentActorRef): Promise<CourseSaved> {
    return orProblem(await this.publishCourse.execute({ actor, courseId: path.id, expectedVersion: body.expectedVersion }));
  }

  /** Takes the course away from the customers and keeps it, with who finished it. Its articles are not touched. */
  @Post(':id/archive')
  @HttpCode(200)
  @ApiOk(courseSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async archive(@Param({ schema: coursePath }) path: CoursePath, @Body({ schema: changeCourseRequestSchema }) body: ChangeCourseRequest, @CurrentActor() actor: AgentActorRef): Promise<CourseSaved> {
    return orProblem(await this.archiveCourse.execute({ actor, courseId: path.id, expectedVersion: body.expectedVersion }));
  }

  /** Brings an archived course back as a draft: nothing goes back to the customers without being published. */
  @Post(':id/restore')
  @HttpCode(200)
  @ApiOk(courseSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async restore(@Param({ schema: coursePath }) path: CoursePath, @Body({ schema: changeCourseRequestSchema }) body: ChangeCourseRequest, @CurrentActor() actor: AgentActorRef): Promise<CourseSaved> {
    return orProblem(await this.restoreCourse.execute({ actor, courseId: path.id, expectedVersion: body.expectedVersion }));
  }

  /** Who finished the course, the last one first, by name and company; never their e-mail. */
  @Get(':id/completions')
  @ApiOk(completerListSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async completions(@Param({ schema: coursePath }) path: CoursePath, @Query({ schema: listCompletersQuerySchema }) page: ListCompletersQuery, @CurrentActor() actor: AgentActorRef): Promise<CompleterList> {
    return completerList(orProblem(await this.listCompleters.execute({ actor, courseId: path.id, ...page })));
  }
}
