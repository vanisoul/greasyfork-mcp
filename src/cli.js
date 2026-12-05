#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { serve } from './server.js';
import { login } from './login.js';
import { safeError } from './errors.js';
import { VERSION } from './package-info.js';
const args=process.argv.slice(2);
try {
  if(!args.length || (args.length===1&&args[0]==='serve'))await serve();
  else if(args[0]==='login')await login(args.slice(1));
  else if(args[0]==='install-browser' && (args.length===1 || (args.length===2&&args[1]==='--dry-run'))) {
    const require=createRequire(import.meta.url);
    const child=spawn(process.execPath,[join(dirname(require.resolve('playwright/package.json')),'cli.js'),'install','chromium',...(args[1]?['--dry-run']:[])],{stdio:'inherit'});
    process.exitCode=await new Promise((r,j)=>{child.once('error',j);child.once('exit',c=>r(c??1));});
  } else if(args.length===1 && ['--help','-h'].includes(args[0]))console.log('Greasy Fork MCP\n用法：greasyfork-mcp [serve | install-browser [--dry-run] | login --ticket CODE [--ssh ALIAS] [--manual-cookie]]\n原始碼：node src/cli.js；未發布 npm 前請使用本機套件 tarball。');
  else if(args.length===1 && args[0]==='--version')console.log(VERSION);
  else throw new Error();
} catch(error) {console.error(JSON.stringify(safeError(error)));process.exitCode=1;}
