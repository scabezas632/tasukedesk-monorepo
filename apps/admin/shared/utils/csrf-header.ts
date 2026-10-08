/** The custom header every request of the panel to a mutating route carries. A cross-site page cannot add it without a CORS preflight, which the BFF never grants. */
export const CSRF_HEADER = 'x-tasuke-csrf';
