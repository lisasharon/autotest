import { assertTestDatabase } from "./database-guard";

export function setup() {
  assertTestDatabase();
  process.env.AUTH_SECRET ||= "test-auth-secret-must-be-32-characters-long";
}
