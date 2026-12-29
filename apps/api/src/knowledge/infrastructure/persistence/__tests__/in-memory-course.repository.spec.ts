import { describe } from 'vitest';
import { InMemoryCourseRepository } from '../../../../../test/fakes/in-memory-course.repository.js';
import { courseRepositoryContract } from './course.repository.contract.js';

describe('the in-memory store of the courses', () => {
  courseRepositoryContract(() => {
    const courses = new InMemoryCourseRepository();
    return Promise.resolve({ courses, reset: () => Promise.resolve(), events: () => Promise.resolve(courses.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});
