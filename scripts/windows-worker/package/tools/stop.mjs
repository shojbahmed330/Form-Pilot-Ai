import { stopWorker } from "./common.mjs";

const silent = process.argv.includes("--silent");
const stopped = stopWorker();
if (!silent) {
  if (stopped.length === 0) {
    console.log("FormPilot Browser Worker চালু ছিল না (বন্ধ করার কিছু নেই)।");
  } else {
    console.log(`FormPilot Browser Worker বন্ধ করা হয়েছে (PID: ${stopped.join(", ")})।`);
    console.log(
      "আবার চালু করতে start-worker.bat চালান। Autostart থাকলে পরবর্তী লগইনে নিজে চালু হবে।",
    );
  }
}
