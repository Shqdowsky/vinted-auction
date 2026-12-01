import type { ALLOWED_IMAGE_MIME_TYPES } from '@auction/shared';

export interface ImageType {
	mime: (typeof ALLOWED_IMAGE_MIME_TYPES)[number];
	/** Extension used for the stored file name; derived from the bytes, never from the client. */
	ext: 'jpg' | 'png' | 'webp';
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];

function startsWith(buf: Buffer, bytes: number[], offset = 0): boolean {
	return buf.length >= offset + bytes.length && bytes.every((b, i) => buf[offset + i] === b);
}

/**
 * Identifies an upload by its magic number. The client's mimetype and file name are ignored on
 * purpose: both are free text, so a renamed .exe or a text file called a.png would pass a check on them.
 * Returns null for anything that is not jpeg, png or webp.
 */
export function sniffImageType(buf: Buffer): ImageType | null {
	if (startsWith(buf, PNG)) return { mime: 'image/png', ext: 'png' };
	if (startsWith(buf, JPEG)) return { mime: 'image/jpeg', ext: 'jpg' };
	// WebP is a RIFF container: "RIFF" <4 byte size> "WEBP". "RIFF" alone is also wav/avi.
	if (startsWith(buf, [0x52, 0x49, 0x46, 0x46]) && startsWith(buf, [0x57, 0x45, 0x42, 0x50], 8)) {
		return { mime: 'image/webp', ext: 'webp' };
	}
	return null;
}
