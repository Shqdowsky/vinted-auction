import { describe, expect, it } from 'vitest';
import { sniffImageType } from './imageType';

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([4, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);

describe('sniffImageType (decided by magic number only)', () => {
	it('recognises png, jpeg and webp', () => {
		expect(sniffImageType(png)).toEqual({ mime: 'image/png', ext: 'png' });
		expect(sniffImageType(jpeg)).toEqual({ mime: 'image/jpeg', ext: 'jpg' });
		expect(sniffImageType(webp)).toEqual({ mime: 'image/webp', ext: 'webp' });
	});

	it.each([
		['empty', Buffer.alloc(0)],
		['text', Buffer.from('hello world, definitely not an image')],
		['windows exe', Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00])],
		['gif', Buffer.from('GIF89a......')],
		['RIFF but not WEBP (wav)', Buffer.concat([Buffer.from('RIFF'), Buffer.from([4, 0, 0, 0]), Buffer.from('WAVEfmt ')])],
		['truncated png header', png.subarray(0, 5)],
		['truncated jpeg header', jpeg.subarray(0, 2)],
	])('rejects %s', (_name, data) => {
		expect(sniffImageType(data)).toBeNull();
	});
});
