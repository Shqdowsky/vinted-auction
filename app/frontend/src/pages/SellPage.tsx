import {
	ALLOWED_IMAGE_MIME_TYPES,
	CATEGORIES,
	IMAGE_FIELD_NAME,
	MAX_AUCTION_DURATION_DAYS,
	MAX_DESCRIPTION_LENGTH,
	MAX_IMAGES,
	MAX_IMAGE_BYTES,
	MAX_TITLE_LENGTH,
	MIN_INCREMENT,
	MIN_START_PRICE,
	type Category,
} from '@auction/shared';
import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { CATEGORY_LABELS } from '../components/categoryLabels';
import { eurosToCents } from '../features/auctions/auctionFilters';
import { useCreateAuctionMutation } from '../features/auctions/auctionsApi';
import {
	filterImages,
	maxEndsAt,
	parseLocalInput,
	toLocalInputValue,
	validateCreateAuction,
	type CreateErrors,
	type CreateField,
} from '../features/auctions/createAuctionValidation';
import { parseApiError } from '../lib/apiError';
import { errorMessage } from '../lib/errorMessages';
import { formatMoney } from '../lib/format';

const FIELDS: readonly CreateField[] = ['title', 'description', 'category', 'startPrice', 'minIncrement', 'endsAt', 'images'];
const MB = 1024 * 1024;

interface Preview {
	file: File;
	url: string;
}

interface FieldProps {
	label: string;
	hint?: string;
	error?: string;
	extra?: ReactNode;
	children: (a: { id: string; 'aria-invalid'?: true; 'aria-describedby'?: string }) => ReactNode;
}

/** Label + control + hint + linked error message. The control gets aria-invalid and aria-describedby. */
function Field({ label, hint, error, extra, children }: FieldProps) {
	const id = useId();
	const described = [hint ? `${id}-hint` : '', extra ? `${id}-extra` : '', error ? `${id}-err` : ''].filter(Boolean).join(' ');
	return (
		<div className="field">
			<label htmlFor={id}>{label}</label>
			{children({ id, 'aria-invalid': error ? true : undefined, 'aria-describedby': described || undefined })}
			{hint && (
				<p id={`${id}-hint`} className="field__hint">
					{hint}
				</p>
			)}
			{extra && (
				<p id={`${id}-extra`} className="field__hint field__hint--end">
					{extra}
				</p>
			)}
			{error && (
				<p id={`${id}-err`} className="field__error">
					{error}
				</p>
			)}
		</div>
	);
}

/** Maps `details` of a validation_error to the form's fields; null when nothing in it matches. */
function serverFieldErrors(details: unknown): CreateErrors | null {
	if (!details || typeof details !== 'object') return null;
	const out: CreateErrors = {};
	for (const field of FIELDS) {
		const value = (details as Record<string, unknown>)[field];
		if (typeof value === 'string') out[field] = value;
	}
	return Object.keys(out).length > 0 ? out : null;
}

export function SellPage() {
	const navigate = useNavigate();
	const [createAuction, { isLoading }] = useCreateAuctionMutation();
	const submitting = useRef(false);
	const [values, setValues] = useState({ title: '', description: '', category: '' as Category | '', startPrice: '', minIncrement: '', endsAt: '' });
	const [previews, setPreviews] = useState<Preview[]>([]);
	const [errors, setErrors] = useState<CreateErrors>({});
	const [imageNotices, setImageNotices] = useState<string[]>([]);
	const [formError, setFormError] = useState<string | null>(null);
	const range = useMemo(() => {
		const now = Date.now();
		return { min: toLocalInputValue(new Date(now)), max: maxEndsAt(now) };
	}, []);

	// Object URLs are released on remove (below) and, for whatever is left, when the page unmounts.
	const latest = useRef(previews);
	latest.current = previews;
	useEffect(
		() => () => {
			for (const p of latest.current) URL.revokeObjectURL(p.url);
		},
		[],
	);

	function setField(field: keyof typeof values, value: string) {
		setValues((v) => ({ ...v, [field]: value }));
		setErrors((e) => ({ ...e, [field]: undefined }));
	}

	function onPick(e: ChangeEvent<HTMLInputElement>) {
		const picked = Array.from(e.target.files ?? []);
		e.target.value = '';
		const { accepted, errors: rejected } = filterImages(
			previews.map((p) => p.file),
			picked,
		);
		setImageNotices(rejected);
		setErrors((er) => ({ ...er, images: undefined }));
		if (accepted.length > 0) setPreviews((list) => [...list, ...accepted.map((file) => ({ file, url: URL.createObjectURL(file) }))]);
	}

	function removeImage(url: string) {
		URL.revokeObjectURL(url);
		setPreviews((list) => list.filter((p) => p.url !== url));
		setImageNotices([]);
		setErrors((er) => ({ ...er, images: undefined }));
	}

	async function onSubmit(e: FormEvent) {
		e.preventDefault();
		if (submitting.current) return;
		setFormError(null);
		const found = validateCreateAuction({ ...values, imageCount: previews.length }, Date.now());
		setErrors(found);
		if (Object.keys(found).length > 0) return;

		const ends = parseLocalInput(values.endsAt);
		const start = eurosToCents(values.startPrice);
		const inc = eurosToCents(values.minIncrement);
		if (!ends || start === null || inc === null) return;
		const body = new FormData();
		body.append('title', values.title.trim());
		body.append('description', values.description.trim());
		body.append('category', values.category);
		body.append('startPrice', String(start));
		body.append('minIncrement', String(inc));
		body.append('endsAt', ends.toISOString());
		for (const p of previews) body.append(IMAGE_FIELD_NAME, p.file);

		submitting.current = true;
		try {
			const result = await createAuction(body);
			if ('error' in result) {
				const parsed = parseApiError(result.error);
				const mapped = parsed.code === 'validation_error' ? serverFieldErrors(parsed.details) : null;
				if (mapped) setErrors(mapped);
				else setFormError(errorMessage(parsed));
				return;
			}
			navigate(`/auctions/${result.data.id}`);
		} finally {
			submitting.current = false;
		}
	}

	const imageMessages = [...imageNotices, ...(errors.images ? [errors.images] : [])];
	const imagesErrorId = 'sell-images-errors';
	const imagesHintId = 'sell-images-hint';

	return (
		<main className="page page--form">
			<h1>Sell</h1>
			<form className="form" onSubmit={onSubmit} noValidate>
				{formError && (
					<p role="alert" className="form__error">
						{formError}
					</p>
				)}

				<Field label="Title" error={errors.title}>
					{(p) => <input {...p} type="text" value={values.title} maxLength={MAX_TITLE_LENGTH * 2} onChange={(e) => setField('title', e.target.value)} />}
				</Field>

				<Field label="Description" error={errors.description} extra={`${values.description.length} / ${MAX_DESCRIPTION_LENGTH}`}>
					{(p) => <textarea {...p} rows={5} value={values.description} onChange={(e) => setField('description', e.target.value)} />}
				</Field>

				<Field label="Category" error={errors.category}>
					{(p) => (
						<select {...p} value={values.category} onChange={(e) => setField('category', e.target.value)}>
							<option value="">Choose a category</option>
							{CATEGORIES.map((c) => (
								<option key={c} value={c}>
									{CATEGORY_LABELS[c]}
								</option>
							))}
						</select>
					)}
				</Field>

				<div className="form__row">
					<Field label="Start price (€)" hint={`Must be at least ${formatMoney(MIN_START_PRICE)}.`} error={errors.startPrice}>
						{(p) => <input {...p} type="text" inputMode="decimal" value={values.startPrice} onChange={(e) => setField('startPrice', e.target.value)} />}
					</Field>
					<Field label="Minimum increment (€)" hint={`Must be at least ${formatMoney(MIN_INCREMENT)}.`} error={errors.minIncrement}>
						{(p) => <input {...p} type="text" inputMode="decimal" value={values.minIncrement} onChange={(e) => setField('minIncrement', e.target.value)} />}
					</Field>
				</div>

				<Field label="Ends at" hint={`Your local time, within the next ${MAX_AUCTION_DURATION_DAYS} days.`} error={errors.endsAt}>
					{(p) => <input {...p} type="datetime-local" min={range.min} max={range.max} value={values.endsAt} onChange={(e) => setField('endsAt', e.target.value)} />}
				</Field>

				<div className="field">
					<label htmlFor="sell-images">Images</label>
					<input
						id="sell-images"
						type="file"
						multiple
						accept={ALLOWED_IMAGE_MIME_TYPES.join(',')}
						aria-invalid={errors.images || imageNotices.length > 0 ? true : undefined}
						aria-describedby={`${imagesHintId}${imageMessages.length > 0 ? ` ${imagesErrorId}` : ''}`}
						onChange={onPick}
					/>
					<p id={imagesHintId} className="field__hint">
						1-{MAX_IMAGES} images, JPEG, PNG or WebP, up to {MAX_IMAGE_BYTES / MB} MB each. The first one is the cover.
					</p>
					{imageMessages.length > 0 && (
						<div id={imagesErrorId} data-testid="images-errors" className="field__errors">
							{imageMessages.map((m) => (
								<p key={m} className="field__error">
									{m}
								</p>
							))}
						</div>
					)}
					{previews.length > 0 && (
						<ul className="previews" aria-label="Selected images">
							{previews.map((p, i) => (
								<li key={p.url} className="previews__item">
									<img src={p.url} alt={p.file.name} />
									{i === 0 && <span className="previews__cover">Cover</span>}
									<button type="button" className="previews__remove" aria-label={`Remove ${p.file.name}`} onClick={() => removeImage(p.url)}>
										×
									</button>
								</li>
							))}
						</ul>
					)}
				</div>

				<button type="submit" className="button button--primary" disabled={isLoading} aria-busy={isLoading}>
					{isLoading ? 'Publishing…' : 'Publish auction'}
				</button>
			</form>
		</main>
	);
}
