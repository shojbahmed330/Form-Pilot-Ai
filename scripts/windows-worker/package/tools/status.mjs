import { LOG_PATH, checkHealth, readEnvFile } from "./common.mjs";

async function main() {
  const env = readEnvFile();
  console.log("=== FormPilot Browser Worker অবস্থা ===");
  console.log(`দোকান: ${env.SHOP_NAME ?? "(সেট করা নেই)"}`);
  console.log(`Worker ID: ${env.WORKER_ID ?? "(সেট করা নেই)"}`);
  console.log(`API: ${env.WORKER_API_BASE_URL ?? "(সেট করা নেই)"}`);
  console.log(`Health URL: http://127.0.0.1:${env.WORKER_HEALTH_PORT || "3002"}/health`);
  const health = await checkHealth(env, 2500);
  if (health === null) {
    console.error("❌ Worker উত্তর দিচ্ছে না (বন্ধ অথবা এখনো চালু হয়নি)।");
    console.error(`লগ দেখুন: ${LOG_PATH}`);
    process.exitCode = 1;
    return;
  }
  console.log("✅ Health OK — Worker চালু আছে।");
  console.log(
    `   Worker ID: ${health.worker_id ?? "-"} | Pool: ${health.pool ?? "-"} | Active jobs: ${health.active_jobs ?? 0}`,
  );
}

main().catch((error) => {
  console.error(`❌ ${error instanceof Error ? error.message : "অজানা সমস্যা"}`);
  process.exitCode = 1;
});
