import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { run } from './lib/process.mjs';

function resolveNpmCommand() {
    const candidates = [
        process.env.npm_execpath,
        path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
        path.resolve(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    ].filter(candidate => candidate && /(?:^|[\\/])npm-cli\.[cm]?js$/i.test(candidate) && existsSync(candidate));
    if (candidates.length) {
        return { command: process.execPath, prefixArgs: [candidates[0]], shell: false };
    }
    return { command: process.platform === 'win32' ? 'npm.cmd' : 'npm', prefixArgs: [], shell: process.platform === 'win32' };
}

const releaseTime = process.argv.includes('--release-time');
const authorized = process.env.PDF_DECOMPILER_PUBLICATION_AUTHORIZED === 'true';
const packageJson = JSON.parse(await fs.readFile('package.json', 'utf8'));

if (releaseTime) {
    const npm = resolveNpmCommand();
    let available = false;
    try {
        await run(npm.command, [...npm.prefixArgs, 'view', packageJson.name, 'name'], npm.shell ? { shell: true } : {});
    } catch (error) {
        if (/E404|404 Not Found/.test(`${error.stderr || ''}${error.message || ''}`)) available = true;
        else throw error;
    }
    if (!available) throw new Error(`The npm package name ${packageJson.name} is already registered. Stop and report the ownership conflict; do not select another name.`);
    console.log(`Release-time npm name ownership check passed: ${packageJson.name} is available.`);
} else {
    console.log('Release-time npm name ownership check: pending by design.');
}

if (!authorized) console.log('Publication authorization: absent. No publish, release, push, or tag operation was performed.');
else console.log('Publication authorization variable is present, but this verification script never publishes.');
