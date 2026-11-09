/**
 * The pictures of the editor's tools, drawn like `UiIcon` (a 24 px grid, one 1.75 px round stroke, so they weigh the same as the panel's) and kept with the editor that alone
 * uses them.
 */
export const EDITOR_ICON_PATHS = {
  bold: 'M7 5h6a3.5 3.5 0 0 1 0 7H7z M7 12h7a3.5 3.5 0 0 1 0 7H7z',
  italic: 'M10 5h8 M6 19h8 M14 5l-4 14',
  underline: 'M7 4v7a5 5 0 0 0 10 0V4 M5 20h14',
  strike: 'M5 12h14 M16 7a4 4 0 0 0-3.5-2h-1A3.5 3.5 0 0 0 8 8.5c0 1.5.9 2.6 2.5 3.5 M8 17a4 4 0 0 0 3.5 2h1a3.5 3.5 0 0 0 3.5-3.5',
  'bullet-list': 'M9 6h11 M9 12h11 M9 18h11 M4.5 6h.01 M4.5 12h.01 M4.5 18h.01',
  'ordered-list': 'M10 6h10 M10 12h10 M10 18h10 M4 4.5L5.5 4v5 M4 9h3 M4 14a1.5 1.5 0 0 1 3 .5c0 1.5-3 2-3 3.5h3',
  heading: 'M6 5v14 M18 5v14 M6 12h12',
  quote: 'M5 12h4v6H5z M5 12c0-3 1.5-5.5 4-6.5 M14 12h4v6h-4z M14 12c0-3 1.5-5.5 4-6.5',
  code: 'M9 7l-5 5 5 5 M15 7l5 5-5 5',
  'code-block': 'M4 5h16v14H4z M9.5 10l-2 2 2 2 M14.5 10l2 2-2 2',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  smile: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z M8.5 14a4 4 0 0 0 7 0 M9 9.5h.01 M15 9.5h.01',
  image: 'M4 5h16v14H4z M4 16l4.5-4.5 4 4 2.5-2.5L20 18 M15 9h.01',
  paperclip: 'M20 11.5l-7.8 7.8a5 5 0 0 1-7-7L13 4.5a3.3 3.3 0 0 1 4.7 4.7l-7.8 7.8a1.7 1.7 0 0 1-2.4-2.4l7.1-7.1',
  'image-text': 'M4 5h16v14H4z M8 10h8 M8 14h5',
  more: 'M5 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z M12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z M19 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2z',
} as const;

export type EditorIconName = keyof typeof EDITOR_ICON_PATHS;
