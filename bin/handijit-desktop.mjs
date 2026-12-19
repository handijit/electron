#!/usr/bin/env node
// A program's release, smoke test, Windows install test and fuse check (`handijit-desktop help`).
import { createNodeSystem, runCli } from "@handijitcom/electron/build";

process.exitCode = await runCli(
  createNodeSystem(process.cwd()),
  process.argv.slice(2)
);
