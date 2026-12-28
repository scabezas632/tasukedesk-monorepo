import { createParamDecorator } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';

/** The address of the portal of the academy that a request came to, `https://academy.example.com`, or `undefined` when it came to any other (`customerAddressMiddleware`). */
export const PortalAddress = createParamDecorator((_: unknown, context: ExecutionContext): string | undefined => portalAddressOf(context.switchToHttp().getRequest()));

export const portalAddressOf = ({ academyDomain }: { readonly academyDomain?: string }): string | undefined => (academyDomain === undefined ? undefined : `https://${academyDomain}`);

/** What the API serves at one of its addresses, at that of the portal: its page loads nothing of another (ADR-0176 §5). Whatever goes before the version is of the proxy of that address. */
export function atPortal(url: string | null, portal: string | undefined): string | null {
  const start = url?.indexOf('/v1/') ?? -1;
  return url === null || portal === undefined || start === -1 ? url : `${portal}${url.slice(start)}`;
}
