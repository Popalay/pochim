export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  AI?: Ai;
  SESSION_SECRET: string;
  ADMIN_TOKEN: string;
}
