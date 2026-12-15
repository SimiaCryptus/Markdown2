#!/usr/bin/env node
import { createNodeMd2HtmlIo, runMd2Html } from '../node/md2html.js';

process.exitCode = await runMd2Html(process.argv.slice(2), createNodeMd2HtmlIo());
