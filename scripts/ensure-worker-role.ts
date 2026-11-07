import "dotenv/config";
import pg from "pg";

const password = process.env.WORKER_DB_PASSWORD;
if (!password) {
  console.log("未设置 WORKER_DB_PASSWORD，跳过创建受限数据库角色");
  process.exit(0);
}
if (password.length < 12) {
  console.error("WORKER_DB_PASSWORD 至少需要 12 位");
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error("缺少 DATABASE_URL");
  process.exit(1);
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
const quoted = (await client.query("SELECT quote_literal($1) AS value", [password])).rows[0].value as string;
await client.query(`
  DO $body$
  BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'autotest_worker') THEN
      CREATE ROLE autotest_worker LOGIN PASSWORD ${quoted};
    ELSE
      ALTER ROLE autotest_worker WITH LOGIN PASSWORD ${quoted};
    END IF;
  END
  $body$;
`);
const dbName = (await client.query("SELECT current_database() AS name")).rows[0].name as string;
const dbIdent = (await client.query("SELECT quote_ident($1) AS value", [dbName])).rows[0].value as string;
await client.query(`GRANT CONNECT ON DATABASE ${dbIdent} TO autotest_worker`);
await client.query("GRANT USAGE ON SCHEMA public TO autotest_worker");
const statements = [
  'GRANT SELECT, UPDATE ON TABLE "TestRun" TO autotest_worker',
  'GRANT SELECT, UPDATE ON TABLE "CaseResult" TO autotest_worker',
  'GRANT SELECT, INSERT ON TABLE "Artifact" TO autotest_worker',
  'GRANT SELECT, UPDATE ON TABLE "TestRequest" TO autotest_worker',
  'GRANT SELECT ON TABLE "Environment" TO autotest_worker',
  'GRANT SELECT ON TABLE "AllowedBaseUrl" TO autotest_worker',
];
for (const statement of statements) await client.query(statement);
await client.end();
console.log("已确保 autotest_worker 只有执行测试所需的表权限");
