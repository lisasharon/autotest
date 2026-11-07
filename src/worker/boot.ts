import "dotenv/config";

process.env.PROCESS_ROLE = "worker";

await import("./main");
