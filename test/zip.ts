import { crc32, deflateRawSync } from "node:zlib";

export interface File {
	path: string;
	data: string | Buffer;
	/** What the .zip announces, when it lies. */
	bytes?: number;
	mode?: number;
	flags?: number;
	stored?: boolean;
}

/** A .zip with these files, written by hand so that it can also be a wrong one. */
export function zip(...files: File[]): Buffer {
	const parts: Buffer[] = [];
	const list: Buffer[] = [];
	let offset = 0;
	for (const {
		path,
		data,
		bytes,
		mode = 0o100644,
		flags = 0,
		stored,
	} of files) {
		const raw = Buffer.from(data);
		const packed = stored ? raw : deflateRawSync(raw);
		const name = Buffer.from(path);
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(name.length, 26);
		const entry = Buffer.alloc(46);
		entry.writeUInt32LE(0x02014b50, 0);
		entry.writeUInt16LE(flags, 8);
		entry.writeUInt16LE(stored ? 0 : 8, 10);
		entry.writeUInt32LE(crc32(raw), 16);
		entry.writeUInt32LE(packed.length, 20);
		entry.writeUInt32LE(bytes ?? raw.length, 24);
		entry.writeUInt16LE(name.length, 28);
		entry.writeUInt32LE((mode << 16) >>> 0, 38);
		entry.writeUInt32LE(offset, 42);
		parts.push(local, name, packed);
		list.push(entry, name);
		offset += 30 + name.length + packed.length;
	}
	const directory = Buffer.concat(list);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(files.length, 10);
	end.writeUInt32LE(directory.length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...parts, directory, end]);
}

/** The .zip GitHub makes of a commit: one folder, and the commit as its comment. */
export function repoZip(commit: string, ...files: File[]): Buffer {
	const plain = zip(
		...files.map((f) => ({ ...f, path: `repo-${commit}/${f.path}` })),
	);
	plain.writeUInt16LE(commit.length, plain.length - 2);
	return Buffer.concat([plain, Buffer.from(commit)]);
}
