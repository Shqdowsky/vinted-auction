import {
	ALLOWED_IMAGE_MIME_TYPES,
	CATEGORIES,
	MAX_AUCTION_DURATION_DAYS,
	MAX_DESCRIPTION_LENGTH,
	MAX_IMAGES,
	MAX_IMAGE_BYTES,
	MAX_TITLE_LENGTH,
	MIN_DESCRIPTION_LENGTH,
	MIN_INCREMENT,
	MIN_START_PRICE,
	MIN_TITLE_LENGTH,
	type Category,
} from '@auction/shared';
import { formatMoney } from '../../lib/format';
import { eurosToCents } from './auctionFilters';

export type CreateField = 'title' | 'description' | 'category' | 'startPrice' | 'minIncrement' | 'endsAt' | 'images';
export type CreateErrors = Partial<Record<CreateField, string>>;

export interface CreateAuctionValues {
	title: string;
	description: string;
	category: Category | '';
	/** Euros as typed. */
	startPrice: string;
	minIncrement: string;
	/** `datetime-local` value, local time. */
	endsAt: string;
	imageCount: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MB = 1024 * 1024;

function pad(n: number): string {
	return String(n).padStart(2, '0');
}

/** Date -> the `YYYY-MM-DDTHH:mm` string a datetime-local input uses (local time). */
export function toLocalInputValue(date: Date): string {
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Latest end the picker should offer. */
export function maxEndsAt(now: number): string {
	return toLocalInputValue(new Date(now + MAX_AUCTION_DURATION_DAYS * DAY_MS));
}

/** Parses a datetime-local value as local time; null when empty or invalid. */
export function parseLocalInput(value: string): Date | null {
	if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
	const d = new Date(value);
	return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Mirrors the backend rules (api.md POST /auctions) with the shared constants.
 * The minimum duration is configured on the server (MIN_AUCTION_SECONDS) and is not in @auction/shared,
 * so the client only requires a future date and leaves the lower bound to the server's `endsAt` error.
 */
export function validateCreateAuction(v: CreateAuctionValues, now: number): CreateErrors {
	const errors: CreateErrors = {};
	const title = v.title.trim();
	if (title.length < MIN_TITLE_LENGTH || title.length > MAX_TITLE_LENGTH) {
		errors.title = `Title must be ${MIN_TITLE_LENGTH}-${MAX_TITLE_LENGTH} characters.`;
	}
	const description = v.description.trim().length;
	if (description < MIN_DESCRIPTION_LENGTH || description > MAX_DESCRIPTION_LENGTH) {
		errors.description = `Description must be at most ${MAX_DESCRIPTION_LENGTH} characters.`;
	}
	if (!CATEGORIES.some((c) => c === v.category)) errors.category = 'Choose a category.';

	const start = eurosToCents(v.startPrice);
	if (start === null) errors.startPrice = 'Enter a price in euros, for example 12.50.';
	else if (start < MIN_START_PRICE) errors.startPrice = `Start price must be at least ${formatMoney(MIN_START_PRICE)}.`;

	const inc = eurosToCents(v.minIncrement);
	if (inc === null) errors.minIncrement = 'Enter an amount in euros, for example 0.50.';
	else if (inc < MIN_INCREMENT) errors.minIncrement = `Minimum increment must be at least ${formatMoney(MIN_INCREMENT)}.`;

	const ends = parseLocalInput(v.endsAt);
	if (!ends) errors.endsAt = 'Choose an end date and time.';
	else if (ends.getTime() <= now) errors.endsAt = 'The end must be in the future.';
	else if (ends.getTime() > now + MAX_AUCTION_DURATION_DAYS * DAY_MS) {
		errors.endsAt = `The auction can run for at most ${MAX_AUCTION_DURATION_DAYS} days.`;
	}

	if (v.imageCount < 1) errors.images = 'Add at least one image.';
	else if (v.imageCount > MAX_IMAGES) errors.images = `You can add at most ${MAX_IMAGES} images.`;
	return errors;
}

function isAllowedType(type: string): boolean {
	return ALLOWED_IMAGE_MIME_TYPES.some((t) => t === type);
}

/** Checks newly picked files against type, size and the remaining slots. Accepted ones are kept, each rejected one gets a message. */
export function filterImages(existing: readonly File[], picked: readonly File[]): { accepted: File[]; errors: string[] } {
	const accepted: File[] = [];
	const errors: string[] = [];
	for (const file of picked) {
		if (!isAllowedType(file.type)) errors.push(`${file.name}: only JPEG, PNG or WebP images are allowed.`);
		else if (file.size > MAX_IMAGE_BYTES) errors.push(`${file.name}: images must be at most ${MAX_IMAGE_BYTES / MB} MB.`);
		else if (existing.length + accepted.length >= MAX_IMAGES) errors.push(`${file.name}: you can add at most ${MAX_IMAGES} images.`);
		else accepted.push(file);
	}
	return { accepted, errors };
}
