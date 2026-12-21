/**
 * ADR-0161 §5: the order of a table by one of its columns, for the inbox and the escalations. An order is one word, the one the address keeps: the column, with `-desc` when it is turned
 * around (`subject`, `subject-desc`), or the word of the screen's own order (`home`).
 */
export type OrderDirection = 'asc' | 'desc';

export interface OrderColumn {
  /** The word of the column in an order: the `sort` of the API. */
  readonly id: string;
  /** What the select calls it. */
  readonly label: string;
  /** The direction of the first press: the one a person expects of the column. */
  readonly first: OrderDirection;
  /** What each direction reads as («de la A a la Z»). A column without `desc` reads the same both ways, so it has one. */
  readonly asc: string;
  readonly desc?: string;
}

/** The screen's own order, and the column it is already an order by, when it is one: that column shows as the one that orders the list, and only turns around. */
export interface OrderHome {
  readonly home: string;
  readonly homeAs?: string;
}

const DESC = '-desc';
export const orderToken = (column: string, direction: OrderDirection): string => (direction === 'asc' ? column : `${column}${DESC}`);
export const splitOrder = (token: string): { readonly column: string; readonly direction: OrderDirection } =>
  token.endsWith(DESC) ? { column: token.slice(0, -DESC.length), direction: 'desc' } : { column: token, direction: 'asc' };

const wordsOf = (column: OrderColumn, direction: OrderDirection): string => (direction === 'desc' ? (column.desc ?? column.asc) : column.asc);
/** The same order is never two words: the one of the column the screen is already ordered by is the screen's own. */
const known = (token: string, { home, homeAs }: OrderHome): string => (token === homeAs ? home : token);

export interface OrderHead {
  readonly direction: 'ascending' | 'descending' | 'none';
  /** The order the next press asks for: the natural direction, then the other one, then the screen's own order. */
  readonly next: string;
  /** What the column orders by now or, when it does not order the list, what the first press would. */
  readonly words: string;
}

export function headOf(column: OrderColumn, current: string, screen: OrderHome): OrderHead {
  const { column: ordering, direction } = splitOrder(current === screen.home ? (screen.homeAs ?? screen.home) : current);
  if (ordering !== column.id) return { direction: 'none', next: known(orderToken(column.id, column.first), screen), words: wordsOf(column, column.first) };
  const turned: OrderDirection = column.first === 'asc' ? 'desc' : 'asc';
  return {
    direction: direction === 'asc' ? 'ascending' : 'descending',
    next: direction === column.first && column.desc !== undefined ? known(orderToken(column.id, turned), screen) : screen.home,
    words: wordsOf(column, direction),
  };
}

export interface OrderOption {
  readonly value: string;
  readonly label: string;
}

/** Every order the headers can ask for, the natural direction of each column first. */
export function optionsOf(columns: readonly OrderColumn[], screen: OrderHome, say: (label: string, words: string) => string): OrderOption[] {
  return columns.flatMap((column) => {
    const directions: OrderDirection[] = column.desc === undefined ? ['asc'] : column.first === 'asc' ? ['asc', 'desc'] : ['desc', 'asc'];
    return directions.map((direction) => ({ value: known(orderToken(column.id, direction), screen), label: say(column.label, wordsOf(column, direction)) }));
  });
}
