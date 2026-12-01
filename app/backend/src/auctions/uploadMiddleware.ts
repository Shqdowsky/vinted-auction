import type { RequestHandler } from 'express';
import multer from 'multer';
import { IMAGE_FIELD_NAME, MAX_IMAGES, MAX_IMAGE_BYTES } from '@auction/shared';
import { HttpError } from '../errors';

/**
 * Up to 25 MB (5 files x 5 MB) is held in memory per request. shortcut: switch to disk storage if uploads grow.
 * Memory storage is what lets us write nothing to disk until every field and every file has passed validation.
 */
const upload = multer({
	storage: multer.memoryStorage(),
	limits: {
		files: MAX_IMAGES,
		fileSize: MAX_IMAGE_BYTES, // a file of exactly this size is accepted
		fields: 10, // 6 are used; a little headroom, but not unbounded
		fieldSize: 16 * 1024, // 2000 characters of description is at most 8 KB in UTF-8
		parts: MAX_IMAGES + 10,
	},
}).fields([{ name: IMAGE_FIELD_NAME, maxCount: MAX_IMAGES }]);

/** multer's own errors (and busboy's parse errors) are the client's fault: always 400 JSON, never 500 or HTML. */
function toHttpError(err: unknown): HttpError {
	if (err instanceof multer.MulterError) {
		switch (err.code) {
			case 'LIMIT_FILE_SIZE':
				return new HttpError(400, 'validation_error', 'Invalid request', {
					images: `each image must be at most ${MAX_IMAGE_BYTES / (1024 * 1024)} MB`,
				});
			case 'LIMIT_FILE_COUNT':
				return new HttpError(400, 'validation_error', 'Invalid request', {
					images: `at most ${MAX_IMAGES} images`,
				});
			case 'LIMIT_UNEXPECTED_FILE':
				// With maxCount set, a 6th file in the right field lands here too.
				return new HttpError(400, 'validation_error', 'Invalid request', {
					images:
						err.field === IMAGE_FIELD_NAME
							? `at most ${MAX_IMAGES} images`
							: `unexpected file field, use "${IMAGE_FIELD_NAME}"`,
				});
			default:
				return new HttpError(400, 'validation_error', 'Invalid request', { _: 'too many or too large form fields' });
		}
	}
	return new HttpError(400, 'validation_error', 'Invalid request', { _: 'malformed multipart body' });
}

/** Parses multipart/form-data into req.body and req.files. Mount it after requireAuth. */
export const receiveUpload: RequestHandler = (req, res, next) => {
	upload(req, res, (err: unknown) => next(err ? toHttpError(err) : undefined));
};
