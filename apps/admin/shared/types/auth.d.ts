// Types of the sealed panel session (nuxt-auth-utils). `user` reaches the browser; `secure` never leaves the server.
declare module '#auth-utils' {
  interface User {
    /** The agent's id in Tasuke Desk. */
    id: string;
    displayName: string;
  }

  interface SecureSessionData {
    accessToken: string;
    /** Epoch milliseconds. */
    accessTokenExpiresAt: number;
    refreshToken: string;
    /** Epoch milliseconds: the absolute end of the API session. */
    sessionExpiresAt: number;
  }
}

export {};
