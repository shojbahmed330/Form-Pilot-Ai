import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import {
  DEFAULT_API_BASE_URL,
  DEFAULT_WORKER_ID,
  ENV_PATH,
  GUIDE_PATH,
  LOG_PATH,
  PACKAGE_ROOT,
  checkHealth,
  installChromium,
  isValidWorkerToken,
  readEnvFile,
  runPowerShell,
  spawnSupervisor,
  stopWorker,
  updateEnvFile,
  waitForHealth,
} from "./common.mjs";

const UPDATE_MODE = process.argv.includes("--update");

function lineReader() {
  const isTTY = Boolean(process.stdin.isTTY);
  const piped = isTTY ? [] : fs.readFileSync(0, "utf8").split(/\r?\n/);
  let index = 0;

  async function ask(promptText) {
    process.stdout.write(promptText);
    if (!isTTY) {
      const line = index < piped.length ? piped[index++] : "";
      process.stdout.write("\n");
      return line.trim();
    }
    return new Promise((resolve) => {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      rl.once("line", (line) => {
        rl.close();
        resolve(line.trim());
      });
    });
  }

  async function askSecret(promptText) {
    if (!isTTY) return await ask(promptText);
    return await new Promise((resolve, reject) => {
      const stdin = process.stdin;
      const stdout = process.stdout;
      let value = "";
      stdout.write(promptText);
      if (typeof stdin.setRawMode !== "function") {
        reject(new Error("এই টার্মিনালে গোপন ইনপুট সমর্থিত নয়"));
        return;
      }
      readline.emitKeypressEvents(stdin);
      stdin.setRawMode(true);
      stdin.resume();
      const cleanup = () => {
        stdin.removeListener("keypress", onKey);
        try {
          stdin.setRawMode(false);
        } catch {
          // Ignore.
        }
        stdin.pause();
      };
      const onKey = (str, key = {}) => {
        if (key.name === "return" || key.name === "enter") {
          cleanup();
          stdout.write("\n");
          resolve(value.trim());
          return;
        }
        if (key.ctrl && key.name === "c") {
          cleanup();
          stdout.write("\n");
          process.exit(130);
        }
        if (key.name === "backspace") {
          if (value.length > 0) {
            value = value.slice(0, -1);
            stdout.write("\b \b");
          }
          return;
        }
        if (typeof str === "string" && str.length > 0) {
          const printable = [...str].every((ch) => {
            const code = ch.codePointAt(0) ?? 0;
            return code >= 32 && code !== 127;
          });
          if (printable) {
            value += str;
            stdout.write("*");
          }
        }
      };
      stdin.on("keypress", onKey);
    });
  }

  return { ask, askSecret };
}

function section(title) {
  console.log(`\n=== ${title} ===`);
}

async function main() {
  console.log("================================================");
  console.log("  FormPilot Browser Worker — সহজ সেটআপ (বাংলা)");
  console.log("================================================");
  console.log("এই সেটআপ নিজে থেকেই প্রয়োজনীয় dependency ও Playwright Chromium বসাবে,");
  console.log("আপনার দেওয়া তথ্য শুধু এই ফোল্ডারের .env ফাইলে লিখবে — token কোথাও দেখাবে না।");

  const nodeMajor = Number(process.versions.node.split(".")[0]);
  if (!Number.isFinite(nodeMajor) || nodeMajor < 20) {
    console.error(
      `\n❌ এই Node.js সংস্করণ (${process.versions.node}) খুব পুরোনো। Node.js LTS (20 বা তার বেশি) ইনস্টল করুন।`,
    );
    console.error("বিস্তারিত guide-bn.txt ফাইলে আছে।");
    process.exitCode = 1;
    return;
  }
  console.log(`✓ Node.js পেয়েছি: v${process.versions.node}`);

  const existing = readEnvFile();
  const hasExisting =
    Object.keys(existing).length > 0 && isValidWorkerToken(existing.WORKER_API_TOKEN ?? "");
  if (hasExisting) {
    console.log("\n✓ আগের ইনস্টল পাওয়া গেছে — .env, token ও logs রাখা হবে (আপডেট মোড)।");
  }

  let shopName = existing.SHOP_NAME?.trim() || "";
  let workerId = existing.WORKER_ID?.trim() || DEFAULT_WORKER_ID;
  let token = existing.WORKER_API_TOKEN?.trim() || "";
  const apiBaseUrl = existing.WORKER_API_BASE_URL?.trim() || DEFAULT_API_BASE_URL;

  if (!UPDATE_MODE) {
    const input = lineReader();

    section("ধাপ ১/৬: দোকানের নাম");
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const answer = await input.ask(
        shopName.length > 0
          ? `দোকানের নাম (আগেরটা রাখতে শুধু Enter: ${shopName}): `
          : "দোকানের নাম লিখুন (যেমন: জননী ফটোকপি): ",
      );
      if (answer.length > 0) {
        shopName = answer;
        break;
      }
      if (shopName.length > 0) break;
      console.log("দোকানের নাম খালি রাখা যাবে না।");
    }
    if (shopName.length === 0) throw new Error("দোকানের নাম দেওয়া হয়নি।");

    section("ধাপ ২/৬: এই PC-র Worker নাম");
    console.log("প্রতিটি দোকানের PC-তে আলাদা নাম দিন (ইংরেজি/সংখ্যা/ড্যাশ, যেমন shop-pc-1)।");
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const answer = await input.ask(`Worker ID (Enter চাপলে ডিফল্ট ${workerId}): `);
      const candidate = answer.length > 0 ? answer : workerId;
      if (/^[A-Za-z0-9._-]{2,60}$/.test(candidate)) {
        workerId = candidate;
        break;
      }
      console.log(
        "Worker ID-তে শুধু ইংরেজি অক্ষর, সংখ্যা, ডট, আন্ডারস্কোর ও ড্যাশ দেওয়া যাবে (২–৬০ অক্ষর)।",
      );
      if (attempt === 4) throw new Error("Worker ID সঠিক নয়।");
    }

    section("ধাপ ৩/৬: WORKER_API_TOKEN");
    console.log("Render → formpilot-api → Environment → WORKER_API_TOKEN থেকে কপি করুন।");
    console.log("টাইপ করার সময় পর্দায় শুধু * দেখা যাবে; token কখনো প্রিন্ট বা লগ হবে না।");
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const prompt =
        token.length > 0
          ? "নতুন WORKER_API_TOKEN (আগেরটা রাখতে শুধু Enter): "
          : "WORKER_API_TOKEN পেস্ট করুন (input দেখা যাবে না): ";
      const answer = await input.askSecret(prompt);
      if (answer.length === 0 && token.length > 0) break;
      if (isValidWorkerToken(answer)) {
        token = answer;
        break;
      }
      console.log("Token কমপক্ষে ৩২ অক্ষরের হতে হবে এবং কোথাও স্পেস থাকবে না। আবার চেষ্টা করুন।");
      if (attempt === 3) throw new Error("সঠিক WORKER_API_TOKEN দেওয়া হয়নি।");
    }
    if (!isValidWorkerToken(token)) throw new Error("সঠিক WORKER_API_TOKEN দেওয়া হয়নি।");
    console.log("✓ Token গ্রহণ করা হয়েছে (দেখানো হলো না)।");
  } else if (!isValidWorkerToken(token)) {
    throw new Error(
      "আগের .env-এ WORKER_API_TOKEN পাওয়া যায়নি। আগে setup.bat চালিয়ে token বসান, তারপর update-worker.bat চালান।",
    );
  }

  section("ধাপ ৪/৬: Dependency ও Playwright Chromium প্রস্তুত করা");
  if (!fs.existsSync(path.join(PACKAGE_ROOT, "app", "node_modules", "playwright", "cli.js"))) {
    throw new Error("প্যাকেজের app/node_modules অসম্পূর্ণ। zipটি সম্পূর্ণ খুলেছেন কিনা দেখুন।");
  }
  console.log("Chromium ইনস্টল/আপডেট হচ্ছে (npx playwright install chromium)...");
  if (!installChromium()) {
    throw new Error(
      "Chromium ইনস্টল ব্যর্থ হয়েছে। ইন্টারনেট সংযোগ দেখে আবার setup.bat চালান। বিস্তারিত guide-bn.txt-এ আছে।",
    );
  }
  console.log("✓ Chromium প্রস্তুত।");

  section("ধাপ ৫/৬: সেটিংস সেভ ও অটোস্টার্ট বসানো");
  // First preserve/update .env, then stop any older running worker so the new
  // package code is loaded on restart.
  updateEnvFile({
    SHOP_NAME: shopName,
    WORKER_ID: workerId,
    WORKER_POOL: "browser",
    WORKER_API_BASE_URL: apiBaseUrl,
    WORKER_API_TOKEN: token,
    WORKER_CONCURRENCY: "1",
    WORKER_HEALTH_HOST: existing.WORKER_HEALTH_HOST?.trim() || "127.0.0.1",
    WORKER_HEALTH_PORT: existing.WORKER_HEALTH_PORT?.trim() || "3002",
    WORKER_JOB_TIMEOUT_MS: existing.WORKER_JOB_TIMEOUT_MS?.trim() || "900000",
    WORKER_API_TIMEOUT_MS: existing.WORKER_API_TIMEOUT_MS?.trim() || "30000",
    LOG_LEVEL: existing.LOG_LEVEL?.trim() || "info",
    BROWSER_RUNTIME_ENABLED: existing.BROWSER_RUNTIME_ENABLED?.trim() || "true",
    BROWSER_HEADLESS: existing.BROWSER_HEADLESS?.trim() || "true",
    BROWSER_NAVIGATION_TIMEOUT_MS: existing.BROWSER_NAVIGATION_TIMEOUT_MS?.trim() || "25000",
    BROWSER_ACTION_TIMEOUT_MS: existing.BROWSER_ACTION_TIMEOUT_MS?.trim() || "20000",
    BROWSER_SUBMIT_TIMEOUT_MS: existing.BROWSER_SUBMIT_TIMEOUT_MS?.trim() || "30000",
  });
  console.log(`✓ সেটিংস সেভ হয়েছে: ${ENV_PATH}`);
  console.log(`  দোকান: ${shopName} | Worker ID: ${workerId} | API: ${apiBaseUrl}`);

  const stopped = stopWorker();
  if (stopped.length > 0) {
    console.log(`আগের worker বন্ধ করা হয়েছে (PID: ${stopped.join(", ")})।`);
    await new Promise((resolve) => setTimeout(resolve, 800));
  }

  console.log("Windows অটোস্টার্ট (logon-এ চালু) বসানো হচ্ছে...");
  if (!runPowerShell("install-autostart.ps1")) {
    throw new Error(
      "অটোস্টার্ট বসানো যায়নি। guide-bn.txt-এর সমস্যা অংশ দেখুন, অথবা install-worker-autostart.bat নিজে চালান।",
    );
  }

  section("ধাপ ৬/৬: Worker চালু ও স্বাস্থ্য পরীক্ষা (বাংলায়)");
  const env = readEnvFile();
  const already = await checkHealth(env);
  if (already === null) spawnSupervisor();
  const health = already ?? (await waitForHealth(env, 35_000));
  if (health === null) {
    console.error("❌ Worker সঠিকভাবে চালু হয়নি বা API-তে পৌঁছাতে পারেনি।");
    console.error(`লগ দেখুন: ${LOG_PATH}`);
    console.error(
      "সম্ভাব্য কারণ: ইন্টারনেট নেই, token ভুল, অথবা Render API ঘুমিয়ে আছে — একটু পরে start-worker.bat চালান।",
    );
    process.exitCode = 1;
    return;
  }

  console.log("================================================");
  console.log("✅ Health OK — FormPilot Browser Worker চালু আছে!");
  console.log(`   দোকান: ${shopName} | Worker ID: ${health.worker_id ?? workerId}`);
  console.log(`   Pool: ${health.pool ?? "browser"} | Active jobs: ${health.active_jobs ?? 0}`);
  console.log(`   Health: http://127.0.0.1:${env.WORKER_HEALTH_PORT || "3002"}/health`);
  console.log("   PC চালু হলেই worker নিজে থেকে চালু হবে (autostart বসানো হয়েছে)।");
  console.log(`   লগ ফাইল: ${LOG_PATH}`);
  console.log("   বিস্তারিত নির্দেশনা: guide-bn.txt");
  console.log(
    "   আপডেট: নতুন zip পুরোনো ফোল্ডারে খুলে update-worker.bat চালান (token/.env/log থাকবে)।",
  );
  console.log("   বন্ধ/সরানো: stop-worker.bat / uninstall.bat");
  console.log("================================================");
}

main().catch((error) => {
  console.error(`\n❌ সেটআপ ব্যর্থ: ${error instanceof Error ? error.message : "অজানা সমস্যা"}`);
  console.error(`সমাধানের জন্য guide-bn.txt দেখুন: ${GUIDE_PATH}`);
  process.exitCode = 1;
});
