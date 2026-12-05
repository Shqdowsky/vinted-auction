import { useState } from 'react';
import type { AuctionImage } from '@auction/shared';
import { imageUrl } from '../lib/imageUrl';

/** Main image plus thumbnails. Thumbnails are real buttons, so Tab/Enter/Space work without extra key handling. */
export function Gallery({ images, title }: { images: AuctionImage[]; title: string }) {
	const [selected, setSelected] = useState(0);
	const sorted = [...images].sort((a, b) => a.position - b.position);
	const current = sorted[Math.min(selected, sorted.length - 1)];

	if (!current) {
		return (
			<div className="gallery">
				<div className="gallery__main gallery__main--empty" aria-hidden="true" />
			</div>
		);
	}

	return (
		<div className="gallery">
			<div className="gallery__main">
				<img src={imageUrl(current.url)} alt={title} />
			</div>
			{sorted.length > 1 && (
				<div className="gallery__thumbs">
					{sorted.map((image, i) => (
						<button
							key={image.url}
							type="button"
							className={i === selected ? 'gallery__thumb gallery__thumb--active' : 'gallery__thumb'}
							aria-label={`Show image ${i + 1} of ${sorted.length}`}
							aria-pressed={i === selected}
							onClick={() => setSelected(i)}
						>
							<img src={imageUrl(image.url)} alt="" />
						</button>
					))}
				</div>
			)}
		</div>
	);
}
