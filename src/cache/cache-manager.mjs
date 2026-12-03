import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fingerprint, randomKey, sha256 } from '../core/crypto.mjs';
import { PdfDecompilerError } from '../core/errors.mjs';
import { CANONICAL_FORMAT_VERSION, EXTRACTION_REVISION } from '../model/canonical.mjs';
import { BM25_INDEX_VERSION } from '../search/bm25.mjs';

const DAY = 86_400_000;
const execFileAsync = promisify(execFile);

async function exists(target) {
    return fs.access(target).then(() => true, () => false);
}

function canonicalAssetFilename(asset) {
    const extension = asset.mimeType === 'image/jpeg' ? 'jpg' : 'png';
    return `${sha256(asset.id).slice(0, 24)}.${extension}`;
}

async function atomicJson(target, value, mode = 0o600) {
    await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    const json = `${JSON.stringify(value)}\n`;
    await fs.writeFile(temp, json, { mode });
    await fs.rename(temp, target);
    return json;
}

function processAlive(pid) {
    try { process.kill(pid, 0); return true; } catch { return false; }
}

function ownerIdentity() {
    return fingerprint({ user: os.userInfo().username, uid: process.getuid?.() ?? null, home: os.homedir() }).slice(0, 24);
}

async function directoryBytes(root) {
    let total = 0;
    for (const entry of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
        const target = path.join(root, entry.name);
        if (entry.isDirectory()) total += await directoryBytes(target);
        else total += (await fs.stat(target).catch(() => ({ size: 0 }))).size;
    }
    return total;
}

async function restrictWindowsDirectory(root) {
    const account = process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${os.userInfo().username}` : os.userInfo().username;
    await execFileAsync('icacls.exe', [root, '/inheritance:r', '/grant:r', `${account}:(OI)(CI)F`], { windowsHide: true, timeout: 10_000 });
}

export class CacheManager {
    constructor(config) {
        this.config = config;
        this.mode = config.cache.mode;
        this.ownerId = ownerIdentity();
        this.processId = `${process.pid}-${Date.now()}-${randomUUID()}`;
        this.leases = new Map();
    }

    async init() {
        if (this.mode === 'persistent') {
            this.root = path.join(this.config.cache.directory, 'users', this.ownerId);
            await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
            await fs.chmod(this.root, 0o700).catch(() => {});
            if (process.platform === 'win32') {
                const aclMarker = path.join(this.root, `.acl-owner-${this.ownerId}`);
                if (!(await exists(aclMarker))) {
                    let aclApplied = true;
                    await restrictWindowsDirectory(this.root).catch(error => {
                        aclApplied = false;
                        if (!this.config.cache.allowSharedRoot) throw new PdfDecompilerError('unsafe_cache_permissions', 'The persistent cache ACL could not be restricted to its owner.', { cause: error.code });
                    });
                    if (aclApplied) {
                        await fs.writeFile(aclMarker, `${Date.now()}\n`, { mode: 0o600 }).catch(() => {});
                    }
                    this.permissionStatus = aclApplied ? 'windows-acl-owner-restricted' : 'shared-root-unrestricted';
                } else {
                    this.permissionStatus = 'windows-acl-owner-restricted';
                }
            } else {
                const stat = await fs.stat(this.root);
                if ((stat.mode & 0o077) !== 0 && !this.config.cache.allowSharedRoot) {
                    throw new PdfDecompilerError('unsafe_cache_permissions', 'Persistent cache permissions are not owner-restricted.');
                }
                this.permissionStatus = (stat.mode & 0o077) === 0 ? 'verified-owner-only' : 'shared-root-unrestricted';
            }
        } else {
            const activeRoot = path.join(os.tmpdir(), 'pdf-decompiler-mcp-active', this.ownerId);
            await fs.mkdir(activeRoot, { recursive: true, mode: 0o700 });
            await this.cleanupAbandoned(activeRoot);
            this.root = path.join(activeRoot, this.processId);
            await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
            if (process.platform === 'win32' && this.mode === 'ephemeral') {
                await restrictWindowsDirectory(this.root).catch(() => {});
            }
            await atomicJson(path.join(this.root, 'owner.json'), { ownerId: this.ownerId, pid: process.pid, createdAt: Date.now(), mode: this.mode });
            this.permissionStatus = 'owner-restricted-temporary';
        }
        await fs.mkdir(path.join(this.root, 'documents'), { recursive: true, mode: 0o700 });
        await fs.mkdir(path.join(this.root, 'locks'), { recursive: true, mode: 0o700 });
        await this.loadCursorKeys();
        return this;
    }

    async cleanupAbandoned(activeRoot) {
        const cutoff = Date.now() - DAY;
        for (const entry of await fs.readdir(activeRoot, { withFileTypes: true }).catch(() => [])) {
            if (!entry.isDirectory()) continue;
            const target = path.join(activeRoot, entry.name);
            const owner = await fs.readFile(path.join(target, 'owner.json'), 'utf8').then(JSON.parse, () => null);
            if (!owner || owner.ownerId !== this.ownerId || owner.createdAt > cutoff || processAlive(owner.pid)) continue;
            await fs.rm(target, { recursive: true, force: true });
        }
    }

    async loadCursorKeys() {
        const target = path.join(this.root, 'cursor-keys.json');
        this.cursorKeys = await this.withLock('_cache', 'cursor-keys', async () => {
            let stored = await fs.readFile(target, 'utf8').then(JSON.parse, () => null);
            if (!stored?.activeKeyId || !stored?.keys?.[stored.activeKeyId]) {
                const key = randomKey();
                const keyId = sha256(key).slice(0, 16);
                stored = { activeKeyId: keyId, keys: { [keyId]: key.toString('base64') }, createdAt: new Date().toISOString() };
                await atomicJson(target, stored);
            }
            return stored;
        });
    }

    cursorKeyring() {
        return {
            activeKeyId: this.cursorKeys.activeKeyId,
            keys: Object.fromEntries(Object.entries(this.cursorKeys.keys).map(([id, value]) => [id, Buffer.from(value, 'base64')])),
        };
    }

    async rotateCursorKey({ retainPrevious = true } = {}) {
        return this.withLock('_cache', 'cursor-keys', async () => {
            const stored = await fs.readFile(path.join(this.root, 'cursor-keys.json'), 'utf8').then(JSON.parse);
            const key = randomKey();
            const keyId = sha256(key).slice(0, 16);
            const keys = retainPrevious ? stored.keys : {};
            this.cursorKeys = { activeKeyId: keyId, keys: { ...keys, [keyId]: key.toString('base64') }, rotatedAt: new Date().toISOString() };
            await atomicJson(path.join(this.root, 'cursor-keys.json'), this.cursorKeys);
            return keyId;
        });
    }

    generationPath(documentId, generation) {
        return path.join(this.root, 'documents', documentId, generation);
    }

    sourcePdfPath(documentId, generation) {
        return path.join(this.generationPath(documentId, generation), 'source.pdf');
    }

    derivedPath(documentId, generation, id) {
        return path.join(this.root, 'derived', documentId, generation, `${sha256(id)}.json`);
    }

    derivedBinaryPath(documentId, generation, id, mimeType) {
        const ext = mimeType === 'image/jpeg' ? 'jpg' : 'png';
        return path.join(this.root, 'derived', documentId, generation, `${sha256(id)}.${ext}`);
    }

    markdownPaths(documentId, generation, serializerFingerprint) {
        const root = path.join(this.root, 'derived', documentId, generation, 'markdown');
        return {
            root,
            content: path.join(root, `${serializerFingerprint}.md`),
            manifest: path.join(root, `${serializerFingerprint}.json`),
        };
    }

    async createDerivedTempFile(documentId, generation) {
        const root = path.join(this.root, 'staging', documentId, generation);
        await fs.mkdir(root, { recursive: true, mode: 0o700 });
        return path.join(root, `${process.pid}-${randomUUID()}.tmp`);
    }

    semanticPath(documentId, generation) {
        return path.join(this.root, 'indexes', documentId, generation, 'semantic.meta.json');
    }

    semanticBinaryPath(documentId, generation) {
        return path.join(this.root, 'indexes', documentId, generation, 'semantic.bin');
    }

    async generationExists(documentId, generation) {
        const manifest = await fs.readFile(path.join(this.generationPath(documentId, generation), 'manifest.json'), 'utf8').then(JSON.parse, () => null);
        return manifest?.version === CANONICAL_FORMAT_VERSION && manifest?.canonicalFormatVersion === CANONICAL_FORMAT_VERSION;
    }

    lockPath(documentId, generation) {
        return path.join(this.root, 'locks', `${documentId}-${generation}.lock`);
    }

    async withLock(documentId, generation, callback, timeoutMs = 10_000) {
        const lock = this.lockPath(documentId, generation);
        const lockId = randomUUID();
        const deadline = Date.now() + timeoutMs;
        await fs.mkdir(path.dirname(lock), { recursive: true, mode: 0o700 });
        while (true) {
            try {
                const handle = await fs.open(lock, 'wx', 0o600);
                try {
                    await handle.writeFile(JSON.stringify({ pid: process.pid, lockId, createdAt: Date.now() }));
                } finally {
                    await handle.close();
                }
                break;
            } catch (error) {
                if (error.code !== 'EEXIST') throw error;
                const stale = await fs.readFile(lock, 'utf8').then(JSON.parse, () => null);
                let canReap = false;
                if (stale && Number.isInteger(stale.pid)) {
                    // Only reap locks owned by dead processes; never break a live process's lock.
                    canReap = !processAlive(stale.pid);
                } else {
                    // Empty or corrupted lockfile left by a crash between open('wx') and writeFile.
                    const stat = await fs.stat(lock).catch(() => null);
                    if (stat && Date.now() - stat.mtimeMs > 5_000) canReap = true;
                }
                if (canReap) {
                    const reapPath = `${lock}.reap-${process.pid}-${randomUUID()}`;
                    const renamed = await fs.rename(lock, reapPath).then(() => true, () => false);
                    if (renamed) await fs.rm(reapPath, { force: true }).catch(() => {});
                    continue;
                }
                if (Date.now() >= deadline) throw new PdfDecompilerError('cache_locked', 'The document cache is busy.');
                await new Promise(resolve => setTimeout(resolve, 50));
            }
        }
        try {
            return await callback();
        } finally {
            const current = await fs.readFile(lock, 'utf8').then(JSON.parse, () => null);
            if (!current || current.lockId === lockId) {
                await fs.rm(lock, { force: true }).catch(() => {});
            }
        }
    }

    scheduleEvict() {
        if (this.mode !== 'persistent' || this._closed || this._evictTimer) return;
        this._evictTimer = setTimeout(() => {
            this._evictTimer = null;
            if (this._closed) return;
            const run = this.evict().catch(() => {}).finally(() => {
                if (this._evictPromise === run) this._evictPromise = null;
            });
            this._evictPromise = run;
        }, 250);
        this._evictTimer.unref?.();
    }

    async saveGeneration(model, pdfBytes, bm25 = null, semantic = null) {
        const destination = this.generationPath(model.documentId, model.extractionFingerprint);
        const saved = await this.withLock(model.documentId, model.extractionFingerprint, async () => {
            const existingManifest = await fs.readFile(path.join(destination, 'manifest.json'), 'utf8').then(JSON.parse, () => null);
            if (existingManifest?.version === CANONICAL_FORMAT_VERSION && existingManifest?.canonicalFormatVersion === model.canonicalFormatVersion) return destination;
            if (existingManifest) await fs.rm(destination, { recursive: true, force: true });
            const staging = `${destination}.staging-${process.pid}-${randomUUID()}`;
            await fs.mkdir(path.join(staging, 'assets'), { recursive: true, mode: 0o700 });
            const persistedAssets = [];
            const assetHashes = {};
            for (const asset of model.assets) {
                const filename = asset.data ? canonicalAssetFilename(asset) : null;
                if (filename) {
                    const bytes = Buffer.from(asset.data, 'base64');
                    await fs.writeFile(path.join(staging, 'assets', filename), bytes, { mode: 0o600 });
                    assetHashes[`assets/${filename}`] = sha256(bytes);
                }
                persistedAssets.push({ ...asset, data: undefined, filename });
            }
            const persistedModel = { ...model, assets: persistedAssets };
            await fs.writeFile(path.join(staging, 'source.pdf'), pdfBytes, { mode: 0o600 });
            const canonicalHash = sha256(await atomicJson(path.join(staging, 'canonical.json'), persistedModel));
            if (bm25) await atomicJson(path.join(staging, 'bm25.json'), bm25);
            const manifest = {
                version: CANONICAL_FORMAT_VERSION,
                canonicalFormatVersion: model.canonicalFormatVersion,
                extractionRevision: model.extractionRevision,
                documentId: model.documentId,
                extractionFingerprint: model.extractionFingerprint,
                createdAt: Date.now(),
                lastAccessedAt: Date.now(),
                pdfSha256: model.pdfSha256,
                files: {
                    'source.pdf': model.pdfSha256 || sha256(pdfBytes),
                    'canonical.json': canonicalHash,
                    ...assetHashes,
                },
            };
            await atomicJson(path.join(staging, 'manifest.json'), manifest);
            await fs.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
            await fs.rename(staging, destination);
            await fs.rm(this.tombstonePath(model.documentId, model.extractionFingerprint), { force: true });
            return destination;
        });
        if (semantic) await this.saveSemanticIndex(model.documentId, model.extractionFingerprint, semantic);
        this.scheduleEvict();
        return saved;
    }

    tombstonePath(documentId, generation) {
        return path.join(this.root, 'tombstones', `${documentId}-${generation}.json`);
    }

    async loadGeneration(documentId, generation, { loadBm25 = true, sourceBytes = null } = {}) {
        const root = this.generationPath(documentId, generation);
        const manifest = await fs.readFile(path.join(root, 'manifest.json'), 'utf8').then(JSON.parse, () => null);
        if (!manifest || manifest.version !== CANONICAL_FORMAT_VERSION || manifest.canonicalFormatVersion !== CANONICAL_FORMAT_VERSION
            || manifest.documentId !== documentId || manifest.extractionFingerprint !== generation) return null;
        const corrupt = async () => {
            await this.deleteGeneration(documentId, generation, { ignoreMissing: true, reason: 'corrupt' }).catch(error => {
                if (error.code !== 'CACHE_GENERATION_IN_USE') throw error;
            });
            return null;
        };
        const canonicalBytes = await fs.readFile(path.join(root, 'canonical.json')).catch(() => null);
        if (!canonicalBytes || sha256(canonicalBytes) !== manifest.files?.['canonical.json']) return corrupt();
        const model = JSON.parse(canonicalBytes.toString('utf8'));
        if (model.canonicalFormatVersion !== CANONICAL_FORMAT_VERSION || model.extractionRevision !== EXTRACTION_REVISION) return null;
        const pdfHash = documentId.slice('doc_'.length);
        if (model.documentId !== documentId || model.extractionFingerprint !== generation || model.pdfSha256 !== pdfHash
            || manifest.files['source.pdf'] !== pdfHash) return corrupt();
        // A source open already hashed its input to obtain documentId.
        const pdfBytes = sourceBytes ?? await fs.readFile(path.join(root, 'source.pdf')).catch(() => null);
        if (!pdfBytes || (!sourceBytes && sha256(pdfBytes) !== pdfHash)) return corrupt();
        manifest.lastAccessedAt = Date.now();
        await atomicJson(path.join(root, 'manifest.json'), manifest);
        const bm25 = loadBm25 ? await this.loadBm25Index(documentId, generation) : null;
        const semantic = await this.loadSemanticIndex(documentId, generation);
        return { model, pdfBytes, bm25, semantic };
    }

    async loadCanonicalAsset(documentId, generation, asset) {
        const filename = canonicalAssetFilename(asset);
        if (asset.documentId !== documentId || asset.extractionFingerprint !== generation || asset.filename !== filename || !asset.sha256) return null;
        const bytes = await fs.readFile(path.join(this.generationPath(documentId, generation), 'assets', filename)).catch(() => null);
        return bytes && sha256(bytes) === asset.sha256 ? bytes.toString('base64') : null;
    }

    async saveDerivedMarkdown(documentId, generation, serializerFingerprint, sourcePath, metadata) {
        if (this.mode !== 'none' && !(await this.generationExists(documentId, generation))) throw new PdfDecompilerError('cache_generation_missing', 'The extraction generation is unavailable.');
        const targets = this.markdownPaths(documentId, generation, serializerFingerprint);
        return this.withLock(documentId, `${generation}-markdown-${serializerFingerprint.slice(0, 16)}`, async () => {
            const existing = await this.loadDerivedMarkdown(documentId, generation, serializerFingerprint);
            if (existing) return existing;
            const bytes = await fs.readFile(sourcePath);
            const checksum = sha256(bytes);
            if (checksum !== metadata.sha256 || bytes.length !== metadata.bytes) throw new PdfDecompilerError('MARKDOWN_CHECKSUM_FAILED', 'The Markdown export checksum verification failed.');
            await fs.mkdir(targets.root, { recursive: true, mode: 0o700 });
            const stagedContent = `${targets.content}.${process.pid}.${randomUUID()}.tmp`;
            await fs.writeFile(stagedContent, bytes, { mode: 0o600 });
            await fs.rename(stagedContent, targets.content);
            await atomicJson(targets.manifest, {
                version: 1,
                documentId,
                extractionFingerprint: generation,
                serializerFingerprint,
                markdownFormatVersion: 1,
                tableDetail: 'full',
                bytes: bytes.length,
                sha256: checksum,
                createdAt: Date.now(),
            });
            return { text: bytes.toString('utf8'), bytes: bytes.length, sha256: checksum, ...metadata };
        });
    }

    async hasDerivedMarkdown(documentId, generation, serializerFingerprint) {
        const targets = this.markdownPaths(documentId, generation, serializerFingerprint);
        const manifest = await fs.readFile(targets.manifest, 'utf8').then(JSON.parse, () => null);
        if (!manifest || manifest.version !== 1 || manifest.documentId !== documentId
            || manifest.extractionFingerprint !== generation || manifest.serializerFingerprint !== serializerFingerprint) return false;
        const stat = await fs.stat(targets.content).catch(() => null);
        return Boolean(stat && stat.size === manifest.bytes);
    }

    async loadDerivedMarkdown(documentId, generation, serializerFingerprint) {
        const targets = this.markdownPaths(documentId, generation, serializerFingerprint);
        const manifest = await fs.readFile(targets.manifest, 'utf8').then(JSON.parse, () => null);
        if (!manifest || manifest.version !== 1 || manifest.documentId !== documentId
            || manifest.extractionFingerprint !== generation || manifest.serializerFingerprint !== serializerFingerprint) return null;
        const bytes = await fs.readFile(targets.content).catch(() => null);
        if (!bytes || bytes.length !== manifest.bytes || sha256(bytes) !== manifest.sha256) {
            await fs.rm(targets.content, { force: true });
            await fs.rm(targets.manifest, { force: true });
            return null;
        }
        return { text: bytes.toString('utf8'), bytes: bytes.length, sha256: manifest.sha256, manifest };
    }

    async loadSemanticIndex(documentId, generation) {
        const metaTarget = this.semanticPath(documentId, generation);
        const binTarget = this.semanticBinaryPath(documentId, generation);
        const meta = await fs.readFile(metaTarget, 'utf8').then(JSON.parse, () => null);
        if (meta && meta.version === 2 && Number.isInteger(meta.dimension) && Array.isArray(meta.documents)) {
            const raw = await fs.readFile(binTarget).catch(() => null);
            const expectedBytes = meta.documents.length * meta.dimension * 4;
            if (raw && raw.byteLength === expectedBytes && (!meta.binSha256 || sha256(raw) === meta.binSha256)) {
                const aligned = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
                const documents = meta.documents.map((doc, idx) => ({
                    ...doc,
                    embedding: aligned.subarray(idx * meta.dimension, (idx + 1) * meta.dimension),
                }));
                return { version: 2, model: meta.model, dimension: meta.dimension, documents };
            }
        }
        const root = this.generationPath(documentId, generation);
        const legacy = await fs.readFile(path.join(root, 'semantic.json'), 'utf8').then(JSON.parse, () => null);
        if (legacy && Array.isArray(legacy.documents)) {
            const expectedDim = legacy.dimension || legacy.model?.dimension || 384;
            const documents = [];
            for (const doc of legacy.documents) {
                const vec = doc.embedding instanceof Float32Array
                    ? doc.embedding
                    : Array.isArray(doc.embedding) ? Float32Array.from(doc.embedding) : null;
                if (!vec || vec.length !== expectedDim) return null;
                documents.push({ ...doc, embedding: vec });
            }
            return { ...legacy, dimension: expectedDim, documents };
        }
        return null;
    }

    async saveSemanticIndex(documentId, generation, semantic) {
        if (!(await this.generationExists(documentId, generation))) throw new PdfDecompilerError('cache_generation_missing', 'The extraction generation is unavailable.');
        return this.withLock(documentId, `${generation}-semantic`, async () => {
            const metaTarget = this.semanticPath(documentId, generation);
            if (await exists(metaTarget)) return;
            const binTarget = this.semanticBinaryPath(documentId, generation);
            const docs = semantic.documents || [];
            const dimension = semantic.dimension || docs[0]?.embedding?.length || semantic.model?.dimension || 384;
            const packed = new Float32Array(docs.length * dimension);
            const metaDocs = docs.map((doc, idx) => {
                const { embedding, ...rest } = doc;
                if (embedding?.length === dimension) packed.set(embedding, idx * dimension);
                return rest;
            });
            const binBytes = Buffer.from(packed.buffer, packed.byteOffset, packed.byteLength);
            const binSha256 = sha256(binBytes);
            await fs.mkdir(path.dirname(binTarget), { recursive: true, mode: 0o700 });
            const tempBin = `${binTarget}.${process.pid}.${randomUUID()}.tmp`;
            await fs.writeFile(tempBin, binBytes, { mode: 0o600 });
            await fs.rename(tempBin, binTarget);
            await atomicJson(metaTarget, { version: 2, model: semantic.model, dimension, binSha256, documents: metaDocs });
        });
    }

    async loadBm25Index(documentId, generation) {
        try {
            const bm25 = JSON.parse(await fs.readFile(path.join(this.generationPath(documentId, generation), 'bm25.json'), 'utf8'));
            return bm25?.version === BM25_INDEX_VERSION ? bm25 : null;
        } catch {
            return null;
        }
    }

    async saveBm25Index(documentId, generation, bm25) {
        if (!(await this.generationExists(documentId, generation))) throw new PdfDecompilerError('cache_generation_missing', 'The extraction generation is unavailable.');
        await this.withLock(documentId, `${generation}-bm25`, () => atomicJson(path.join(this.generationPath(documentId, generation), 'bm25.json'), bm25));
    }

    async saveDerivedAsset(asset) {
        if (!(await this.generationExists(asset.documentId, asset.extractionFingerprint))) {
            throw new PdfDecompilerError('cache_generation_missing', 'The extraction generation is unavailable.');
        }
        const target = this.derivedPath(asset.documentId, asset.extractionFingerprint, asset.id);
        await this.withLock(asset.documentId, `${asset.extractionFingerprint}-derived-${sha256(asset.id).slice(0, 12)}`, async () => {
            if (await exists(target)) return;
            const binaryPath = this.derivedBinaryPath(asset.documentId, asset.extractionFingerprint, asset.id, asset.mimeType);
            await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
            if (asset.data) {
                const tempBin = `${binaryPath}.${process.pid}.${randomUUID()}.tmp`;
                await fs.writeFile(tempBin, Buffer.from(asset.data, 'base64'), { mode: 0o600 });
                await fs.rename(tempBin, binaryPath);
            }
            const { data: _data, ...meta } = asset;
            await atomicJson(target, { ...meta, binaryFile: path.basename(binaryPath) });
        });
        return target;
    }

    async loadDerivedAsset(documentId, generation, id) {
        const target = this.derivedPath(documentId, generation, id);
        const asset = await fs.readFile(target, 'utf8').then(JSON.parse, () => null);
        if (!asset || asset.documentId !== documentId || asset.extractionFingerprint !== generation || asset.id !== id) return null;
        if (asset.binaryFile) {
            const binBytes = await fs.readFile(path.join(path.dirname(target), asset.binaryFile)).catch(() => null);
            if (!binBytes || sha256(binBytes) !== asset.sha256) return null;
            const { binaryFile: _bf, ...rest } = asset;
            return { ...rest, data: binBytes.toString('base64') };
        }
        if (!asset.data || sha256(Buffer.from(asset.data, 'base64')) !== asset.sha256) return null;
        return asset;
    }

    async acquireLease(documentId, generation) {
        if (!(await this.generationExists(documentId, generation))) throw new PdfDecompilerError('cache_generation_missing', 'The extraction generation is unavailable.');
        const root = this.generationPath(documentId, generation);
        const leaseId = `${process.pid}-${randomUUID()}`;
        const leasePath = path.join(root, 'leases', `${leaseId}.json`);
        await atomicJson(leasePath, { pid: process.pid, ownerId: this.ownerId, createdAt: Date.now() });
        this.leases.set(leaseId, leasePath);
        return leaseId;
    }

    async releaseLease(leaseId) {
        const target = this.leases.get(leaseId);
        if (!target) return;
        await fs.rm(target, { force: true });
        this.leases.delete(leaseId);
    }

    async activeLeases(documentId, generation) {
        const directory = path.join(this.generationPath(documentId, generation), 'leases');
        let active = 0;
        for (const name of await fs.readdir(directory).catch(() => [])) {
            const target = path.join(directory, name);
            const lease = await fs.readFile(target, 'utf8').then(JSON.parse, () => null);
            if (lease && lease.ownerId === this.ownerId && processAlive(lease.pid)) active += 1;
            else await fs.rm(target, { force: true });
        }
        return active;
    }

    async deleteGeneration(documentId, generation, { ignoreMissing = false, reason = 'deleted' } = {}) {
        return this.withLock(documentId, generation, async () => {
            const target = this.generationPath(documentId, generation);
            const derived = path.join(this.root, 'derived', documentId, generation);
            const hadGeneration = await exists(target);
            if (!hadGeneration && !(this.mode === 'none' && await exists(derived))) {
                if (ignoreMissing) {
                    await atomicJson(this.tombstonePath(documentId, generation), { reason, deletedAt: Date.now() });
                    return { deleted: false, verified: true };
                }
                throw new PdfDecompilerError('cache_generation_missing', 'The extraction generation is unavailable.');
            }
            if (hadGeneration && await this.activeLeases(documentId, generation)) throw new PdfDecompilerError('CACHE_GENERATION_IN_USE', 'The extraction generation is actively leased.');
            await fs.rm(target, { recursive: true, force: true });
            await fs.rm(derived, { recursive: true, force: true });
            await fs.rm(path.dirname(this.semanticPath(documentId, generation)), { recursive: true, force: true });
            await atomicJson(this.tombstonePath(documentId, generation), { reason, deletedAt: Date.now() });
            return { deleted: true, verified: !(await exists(target)) && !(await exists(derived)) };
        });
    }

    async unavailableReason(documentId, generation) {
        const tombstone = await fs.readFile(this.tombstonePath(documentId, generation), 'utf8').then(JSON.parse, () => null);
        return tombstone?.reason || 'missing';
    }

    async cleanupDocumentState(documentId, generation) {
        if (this.mode === 'persistent') return;
        await this.deleteGeneration(documentId, generation, { ignoreMissing: true, reason: 'closed' });
    }

    async evict() {
        if (this.mode !== 'persistent') return { removed: [] };
        const documentsRoot = path.join(this.root, 'documents');
        const entries = [];
        for (const documentName of await fs.readdir(documentsRoot).catch(() => [])) {
            for (const generation of await fs.readdir(path.join(documentsRoot, documentName)).catch(() => [])) {
                const root = path.join(documentsRoot, documentName, generation);
                const manifest = await fs.readFile(path.join(root, 'manifest.json'), 'utf8').then(JSON.parse, () => null);
                if (manifest) entries.push({
                    documentId: documentName,
                    generation,
                    root,
                    manifest,
                    bytes: await directoryBytes(root)
                        + await directoryBytes(path.join(this.root, 'derived', documentName, generation))
                        + await directoryBytes(path.join(this.root, 'indexes', documentName, generation)),
                });
            }
        }
        entries.sort((a, b) => a.manifest.lastAccessedAt - b.manifest.lastAccessedAt || a.root.localeCompare(b.root));
        let total = entries.reduce((sum, entry) => sum + entry.bytes, 0);
        const cutoff = Date.now() - this.config.cache.retentionDays * DAY;
        const removed = [];
        for (const entry of entries) {
            if (entry.manifest.lastAccessedAt >= cutoff && total <= this.config.cache.maxBytes) continue;
            if (await this.activeLeases(entry.documentId, entry.generation)) continue;
            const result = await this.deleteGeneration(entry.documentId, entry.generation, { ignoreMissing: true, reason: 'evicted' });
            if (result.deleted) { total -= entry.bytes; removed.push({ documentId: entry.documentId, generation: entry.generation }); }
        }
        return { removed, remainingBytes: total };
    }

    status(model) {
        return {
            mode: this.mode,
            location: this.mode === 'none' ? 'process-local' : this.generationPath(model.documentId, model.extractionFingerprint),
            permissionStatus: this.permissionStatus,
            retentionDays: this.config.cache.retentionDays,
            maxBytes: this.config.cache.maxBytes,
            stores: this.mode === 'none' ? ['markdown_exports'] : ['original_pdf', 'canonical_json', 'extracted_text', 'images', 'renders', 'markdown_exports', 'bm25_index', 'semantic_index', 'metadata', 'embeddings'],
            processLocal: this.mode !== 'persistent',
        };
    }

    async close() {
        this._closed = true;
        if (this._evictTimer) {
            clearTimeout(this._evictTimer);
            this._evictTimer = null;
        }
        if (this._evictPromise) {
            await this._evictPromise.catch(() => {});
            this._evictPromise = null;
        }
        for (const leaseId of [...this.leases.keys()]) await this.releaseLease(leaseId);
        if (this.mode !== 'persistent') await fs.rm(this.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
}
