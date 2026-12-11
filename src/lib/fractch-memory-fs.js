/**
 * 轻量内存文件系统，接口兼容 fractch 的 toPromiseFs / lightning-fs 风格。
 * 用于在超级重构窗口里把「作品 project.json + 素材」与「FRACTCH 文本」互相转换，
 * 不依赖 IndexedDB，也不需要 git 工作区。
 *
 * 提供的最小接口：
 *   - stat(path)       -> {isDirectory(), isFile(), type, size}
 *   - mkdir(path)
 *   - readFile(path[, enc])
 *   - writeFile(path, data)      data 为 string 或 Uint8Array
 *   - readdir(path)    -> string[]（子项名字）
 *   - unlink(path)
 *   - rmdir(path)
 *   - 以及 .promises 指向自身（兼容 node:fs.promises 风格调用）
 */

const norm = p => {
    const parts = String(p || '').replace(/\\/g, '/').split('/');
    const out = [];
    for (const part of parts) {
        if (!part || part === '.') continue;
        if (part === '..') {
            out.pop();
            continue;
        }
        out.push(part);
    }
    return `/${out.join('/')}`.replace(/^\/$/, '/');
};

const parentOf = p => {
    const n = norm(p);
    const idx = n.lastIndexOf('/');
    return idx <= 0 ? '/' : n.substring(0, idx);
};

const baseOf = p => {
    const n = norm(p);
    return n.substring(n.lastIndexOf('/') + 1);
};

const toBytes = data => {
    if (data instanceof Uint8Array) return new Uint8Array(data);
    if (typeof data === 'string') return new TextEncoder().encode(data);
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (data && data.buffer instanceof ArrayBuffer) {
        return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    }
    return new Uint8Array(0);
};

class MemoryFS {
    constructor (initialFiles) {
        // files: Map<normalizedPath, Uint8Array>
        this.files = new Map();
        this.dirs = new Set(['/']);
        if (initialFiles) {
            for (const [name, data] of initialFiles) {
                const p = norm(name);
                this.ensureParentDirs(p);
                this.files.set(p, toBytes(data));
            }
        }
    }

    ensureParentDirs (p) {
        let cur = '';
        const parts = parentOf(p).split('/').filter(Boolean);
        for (const part of parts) {
            cur += `/${part}`;
            this.dirs.add(cur);
        }
    }

    async stat (path) {
        const p = norm(path);
        const isDir = this.dirs.has(p) || p === '/';
        const isFile = this.files.has(p);
        if (!isDir && !isFile) {
            const err = new Error(`ENOENT: ${p}`);
            err.code = 'ENOENT';
            throw err;
        }
        const size = isFile ? this.files.get(p).byteLength : 0;
        return {
            isDirectory: () => isDir,
            isFile: () => isFile,
            type: isDir ? 'dir' : 'file',
            size
        };
    }

    async mkdir (path) {
        const p = norm(path);
        this.ensureParentDirs(p);
        this.dirs.add(p);
    }

    async readFile (path, enc) {
        const p = norm(path);
        const data = this.files.get(p);
        if (!data) {
            const err = new Error(`ENOENT: ${p}`);
            err.code = 'ENOENT';
            throw err;
        }
        if (enc === 'utf8' || enc === 'utf-8') return new TextDecoder().decode(data);
        return new Uint8Array(data);
    }

    async writeFile (path, data) {
        const p = norm(path);
        this.ensureParentDirs(p);
        this.files.set(p, toBytes(data));
    }

    async readdir (path) {
        const dir = norm(path) === '/' ? '' : norm(path);
        const children = new Set();
        const prefix = dir ? `${dir}/` : '/';
        for (const p of [...this.files.keys(), ...this.dirs]) {
            if (p === '/' || p === dir) continue;
            if (!p.startsWith(prefix)) continue;
            const rest = p.substring(prefix.length);
            if (!rest) continue;
            const child = rest.split('/')[0];
            if (child) children.add(child);
        }
        return [...children];
    }

    async unlink (path) {
        this.files.delete(norm(path));
    }

    async rmdir (path) {
        this.dirs.delete(norm(path));
    }
}

const createMemoryFS = initialFiles => {
    const fs = new MemoryFS(initialFiles);
    // 兼容 node:fs.promises 风格（toPromiseFs 会优先取 .promises）
    fs.promises = fs;
    return fs;
};

export {createMemoryFS};
export default createMemoryFS;
