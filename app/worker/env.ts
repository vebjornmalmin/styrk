export interface Env {
  DB: D1Database;
  /** "1" only in local development and tests. Never set in production. */
  DEV_AUTH?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_JWK?: string;
  VAPID_SUBJECT?: string;
  INVITE_TTL_HOURS?: string;
}

export interface User {
  id: number;
  name: string;
  roles: string[];
}
