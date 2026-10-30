/**
 * Asked of ticketing (ADR-0049 §4, ADR-0087 §2): whether a file of a type ticketing detected (`png`, `pdf`...) is a raster image a browser draws, the only
 * kind a markdown text may show inline. A quick reply's inline image becomes an image of a message once inserted, so ticketing's rule is the one that holds.
 */
export interface CannedResponseInlineImages {
  showsInline(type: string): boolean;
}
