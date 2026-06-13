import { pbkdf2Sync, randomBytes } from "node:crypto";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";

const prompt = createInterface({ input: stdin, output: stdout });
const password = await prompt.question("Admin password: ");
prompt.close();

if (password.length < 12) {
  console.error("Use at least 12 characters.");
  process.exit(1);
}

const salt = randomBytes(16);
const hash = pbkdf2Sync(password, salt, 210_000, 32, "sha256");
const encode = (value) => value.toString("base64url");
console.log(`pbkdf2-sha256$210000$${encode(salt)}$${encode(hash)}`);

