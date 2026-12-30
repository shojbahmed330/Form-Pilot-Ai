import {
  LOG_PATH,
  checkHealth,
  isValidWorkerToken,
  readEnvFile,
  spawnSupervisor,
  stopWorker,
  waitForHealth,
} from "./common.mjs";

const args = new Set(process.argv.slice(2));
const silent = args.has("--silent");
const restart = args.has("--restart");

function say(...lines) {
  if (!silent) console.log(...lines);
}

async function main() {
  const env = readEnvFile();
  if (!isValidWorkerToken(env.WORKER_API_TOKEN ?? "")) {
    console.error("❌ .env ফাইলে WORKER_API_TOKEN নেই। আগে setup.bat চালিয়ে সেটআপ সম্পন্ন করুন।");
    process.exitCode = 1;
    return;
  }

  if (restart) {
    const stopped = stopWorker();
    if (stopped.length > 0) {
      say(`আগের worker বন্ধ করা হয়েছে (PID: ${stopped.join(", ")})।`);
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
  }

  const before = await checkHealth(env);
  if (before !== null && !restart) {
    say("✅ Health OK — FormPilot Browser Worker আগে থেকেই চালু আছে।");
    say(
      `   Worker ID: ${before.worker_id ?? env.WORKER_ID ?? "shop-pc-1"} | Active jobs: ${before.active_jobs ?? 0}`,
    );
    return;
  }

  spawnSupervisor();
  say("FormPilot Browser Worker চালু করা হচ্ছে...");
  const health = await waitForHealth(env, 35_000);
  if (health === null) {
    console.error("❌ Worker স্বাস্থ্য পরীক্ষা ব্যর্থ (Health OK মেলেনি)।");
    console.error(`লগ দেখুন: ${LOG_PATH}`);
    console.error(
      "ইন্টারনেট, WORKER_API_TOKEN এবং Render API সচল আছে কিনা দেখুন; তারপর আবার চেষ্টা করুন।",
    );
    process.exitCode = 1;
    return;
  }
  say("✅ Health OK — Worker চালু আছে!");
  say(
    `   দোকান: ${env.SHOP_NAME ?? "-"} | Worker ID: ${health.worker_id ?? env.WORKER_ID ?? "shop-pc-1"}`,
  );
  say(`   Pool: ${health.pool ?? "browser"} | Active jobs: ${health.active_jobs ?? 0}`);
  say(`   Health: http://127.0.0.1:${env.WORKER_HEALTH_PORT || "3002"}/health`);
  say(`   লগ: ${LOG_PATH}`);
}

main().catch((error) => {
  console.error(`❌ ${error instanceof Error ? error.message : "অজানা সমস্যা"}`);
  process.exitCode = 1;
});
