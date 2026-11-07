import { assertTestDatabase } from "./database-guard";

process.env.AUTH_SECRET ||= "test-auth-secret-must-be-32-characters-long";
process.env.AUTH_TRUST_HOST ||= "true";
process.env.RUNNER_BLOCK_PRIVATE = "false";
delete process.env.REDIS_URL;
assertTestDatabase();
