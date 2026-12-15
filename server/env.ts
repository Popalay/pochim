export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  AI?: Ai;
  SESSION_SECRET: string;
  ADMIN_TOKEN: string;
  ACCESS_ISSUER?: string;
  ACCESS_AUD?: string;
  ACCESS_OWNER_EMAIL?: string;
}
