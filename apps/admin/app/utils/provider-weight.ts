/**
 * The weight rule of the provider buttons on the pre-sign-in screens (DESIGN.md, Buttons): one provider is the view's main move, the action fill; two or more are parallel
 * moves, all secondary. A list that is not known yet, or empty, has no main move either.
 */
export function providerWeight(count: number | undefined): 'action' | 'secondary' {
  return count === 1 ? 'action' : 'secondary';
}
