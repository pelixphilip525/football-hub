import { execSync } from "node:child_process";
import { writeFileSync, unlinkSync, existsSync } from "node:fs";

const secret = ".env.local";
writeFileSync(secret, "TEST_SECRET=do-not-commit\n", "utf8");

try {
  const ignored = execSync(`git check-ignore -v ${secret}`, {
    encoding: "utf8",
  }).trim();
  console.log("OK secret ignored:", ignored);

  let exampleIgnored = false;
  try {
    execSync("git check-ignore -q .env.example");
    exampleIgnored = true;
  } catch {
    exampleIgnored = false;
  }

  if (exampleIgnored) {
    console.error("FAILED: .env.example must not be ignored");
    process.exitCode = 1;
  } else {
    console.log("OK: .env.example is commit-able");
  }
} finally {
  if (existsSync(secret)) unlinkSync(secret);
}
