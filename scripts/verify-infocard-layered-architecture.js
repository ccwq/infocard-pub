'use strict';

const path = require('node:path');
const { loadArchitecture, validateArchitecture } = require('./lib/infocard-layered-architecture');

// exit 0 仅表示契约读取与校验成功；本 CLI 是校验器，不授权任何发布。
const root = path.resolve(process.argv[2] || process.cwd());
let report;
try {
  report = validateArchitecture(root, loadArchitecture(root));
} catch (error) {
  report = { root, fatalError: String(error && error.message || error), errors: [`architecture contract unreadable: ${error && error.code || 'ERROR'}`] };
}
process.stdout.write(`${JSON.stringify(report)}\n`);
process.exitCode = report.errors.length ? 1 : 0;
