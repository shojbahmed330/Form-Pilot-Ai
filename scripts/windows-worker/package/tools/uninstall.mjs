import fs from "node:fs";
import rl from "node:readline";
import { ENV_PATH, LOGS_DIR, PACKAGE_ROOT, RUN_DIR, runPowerShell, stopWorker } from "./common.mjs";

function ask(promptText) {
  if (!process.stdin.isTTY) {
    const lines = fs.readFileSync(0, "utf8").split(/\r?\n/);
    process.stdout.write(`${promptText}${lines[0] ?? ""}\n`);
    return Promise.resolve((lines[0] ?? "").trim().toLowerCase());
  }
  return new Promise((resolve) => {
    const rlInstance = rl.createInterface({ input: process.stdin, output: process.stdout });
    rlInstance.question(promptText, (answer) => {
      rlInstance.close();
      resolve(answer.trim().toLowerCase());
    });
  });
}

async function main() {
  const stopped = stopWorker();
  if (stopped.length > 0) {
    console.log(`Worker বন্ধ করা হয়েছে (PID: ${stopped.join(", ")})।`);
  } else {
    console.log("Worker চালু ছিল না।");
  }
  console.log("Windows অটোস্টার্ট সরানো হচ্ছে...");
  if (!runPowerShell("uninstall-autostart.ps1")) {
    console.warn(
      "সতর্কতা: Scheduled Task / Startup shortcut পুরোপুরি সরানো নাও হতে পারে; guide-bn.txt দেখুন।",
    );
  }
  const answer = await ask("এই PC থেকে .env (token), .run ও logs মুছে ফেলবেন? (h/n): ");
  if (
    answer === "" ||
    answer === "h" ||
    answer === "y" ||
    answer === "yes" ||
    answer === "ha" ||
    answer === "হ্যাঁ"
  ) {
    for (const target of [ENV_PATH, RUN_DIR, LOGS_DIR]) {
      try {
        fs.rmSync(target, { recursive: true, force: true });
      } catch {
        // Best effort.
      }
    }
    console.log("✓ .env (token), .run ও logs মুছে ফেলা হয়েছে।");
  } else {
    console.log("Token/.env ও logs রাখা হলো (পরে নিজে মুছে ফেলতে ভুলবেন না)।");
  }
  console.log("✓ Uninstall সম্পন্ন। Worker-এর ফোল্ডারটি চাইলে হাতে ডিলিট করতে পারেন:");
  console.log(`  ${PACKAGE_ROOT}`);
}

main().catch((error) => {
  console.error(`❌ Uninstall ব্যর্থ: ${error instanceof Error ? error.message : "অজানা সমস্যা"}`);
  process.exitCode = 1;
});
