import { useId, type InputHTMLAttributes } from 'react';

interface Props extends InputHTMLAttributes<HTMLInputElement> {
	label: string;
	error?: string;
}

export function TextField({ label, error, ...rest }: Props) {
	const id = useId();
	return (
		<div className="field">
			<label htmlFor={id}>{label}</label>
			<input id={id} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-err` : undefined} {...rest} />
			{error && (
				<p id={`${id}-err`} className="field__error">
					{error}
				</p>
			)}
		</div>
	);
}
