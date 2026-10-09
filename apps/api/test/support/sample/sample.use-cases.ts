import type { UnitOfWork } from '../../../src/shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../../../src/shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../src/shared/kernel/domain-error.js';
import { Err, Ok } from '../../../src/shared/kernel/result.js';
import type { Result } from '../../../src/shared/kernel/result.js';
import type { EmptySampleLabelError } from './sample.js';
import { Sample } from './sample.js';
import type { SampleRepository } from './sample.repository.js';
import { TEST_TENANT_ID } from '../tenant.js';

const SYSTEM = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'sample-tests' } as const;

/** Creates several samples in ONE unit of work: all of them commit, or none (and none of their events). */
export class CreateSamples {
  constructor(
    private readonly samples: SampleRepository,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(labels: readonly string[]): Promise<Result<string[], EmptySampleLabelError | ConcurrencyError>> {
    const ctx = this.contexts.create({ actor: SYSTEM });
    const ids: string[] = [];
    return this.unitOfWork.run(async (): Promise<Result<string[], EmptySampleLabelError | ConcurrencyError>> => {
      for (const label of labels) {
        const created = Sample.create(label, ctx);
        if (created.isErr()) return created; // propagate: the unit of work rolls back the samples saved so far
        const saved = await this.samples.save(created.unwrap());
        if (saved.isErr()) return saved;
        ids.push(created.unwrap().id);
      }
      return Ok(ids);
    });
  }
}

export class RenameSample {
  constructor(
    private readonly samples: SampleRepository,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(id: string, label: string, loaded?: Sample): Promise<Result<void, EmptySampleLabelError | ConcurrencyError>> {
    const ctx = this.contexts.create({ actor: SYSTEM });
    let sample = loaded;
    if (sample === undefined) {
      const found = await this.samples.findById(id);
      if (found.isNone()) return Err(new ConcurrencyError('Sample', id)); // test-only: "gone" is reported like a conflict
      sample = found.unwrap();
    }
    const renamed = sample.rename(label, ctx);
    if (renamed.isErr()) return renamed;
    return this.samples.save(sample);
  }
}
