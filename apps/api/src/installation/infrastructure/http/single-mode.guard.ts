import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { CanActivate } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { tenancyConfig, TenancyMode } from '../../../shared/infrastructure/tenancy/tenancy.config.js';

/**
 * ADR-0052 §5: the installation's settings exist only in a self-hosted installation (single mode). In hosted mode the route does not exist: 404 before anything else, the
 * agent's authentication included (it is named first in `@UseGuards`), so the answer says nothing about who asked.
 */
@Injectable()
export class SingleModeGuard implements CanActivate {
  constructor(@Inject(tenancyConfig.KEY) private readonly tenancy: ConfigType<typeof tenancyConfig>) {}

  canActivate(): boolean {
    if (this.tenancy.mode !== TenancyMode.SINGLE) throw new NotFoundException();
    return true;
  }
}
