/** The widget version a build is for: `TASUKE_VERSION`, trimmed, or `dev` without one. Throws on a malformed value. */
export function widgetVersionOf(env: Readonly<Record<string, string | undefined>>): string;
