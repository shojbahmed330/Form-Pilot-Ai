import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const root = process.cwd();
const skipDirectories = new Set([".git", "node_modules", "dist", "coverage"]);
const markdownFiles = [];

function collect(directory) {
  for (const entry of readdirSync(directory)) {
    if (skipDirectories.has(entry)) continue;
    const fullPath = join(directory, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) collect(fullPath);
    else if (entry.endsWith(".md")) markdownFiles.push(fullPath);
  }
}

collect(root);

const broken = [];
for (const file of markdownFiles) {
  const content = readFileSync(file, "utf8");
  const links = [...content.matchAll(/\]\((?!https?:\/\/|mailto:|#)([^)#\s]+)(?:#[^)]*)?\)/g)];
  for (const match of links) {
    const target = resolve(dirname(file), match[1]);
    if (!existsSync(target)) broken.push(`${file}: ${match[1]}`);
  }
}

if (broken.length > 0) {
  console.error("Broken relative Markdown links:");
  for (const entry of broken) console.error(`- ${entry}`);
  process.exit(1);
}

console.log(`Link check passed: ${markdownFiles.length} Markdown files, 0 broken links.`);
