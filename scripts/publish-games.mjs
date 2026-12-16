#!/usr/bin/env node
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
const root=fileURLToPath(new URL("..",import.meta.url));
const pkgDir=fileURLToPath(new URL("../packages/games-publish",import.meta.url));
function run(file,args,cwd=root){execFileSync(file,args,{cwd,stdio:"inherit",env:process.env})}
run("npm",["whoami"]);
run("pnpm",["--filter","@agentic-games-studio/publish","build"]);
const otp=process.env.NPM_OTP?.trim();
run("npm",["publish","--access","public",...(otp?["--otp",otp]:[])],pkgDir);
console.log("Published @agentic-games-studio/publish. Command: studio-publish");
