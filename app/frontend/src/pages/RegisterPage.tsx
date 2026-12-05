import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAppSelector } from '../hooks/redux';
import { TextField } from '../components/TextField';
import { parseApiError } from '../lib/apiError';
import { errorMessage } from '../lib/errorMessages';
import { validateRegister, type FieldErrors } from '../features/auth/validation';
import { useRegisterMutation } from '../lib/api';

const FIELDS = ['name', 'email', 'password'] as const;

function serverFieldErrors(details: unknown): FieldErrors {
	const out: FieldErrors = {};
	if (details && typeof details === 'object') {
		for (const f of FIELDS) {
			const reason = (details as Record<string, unknown>)[f];
			if (typeof reason === 'string') out[f] = reason;
		}
	}
	return out;
}

export function RegisterPage() {
	const token = useAppSelector((s) => s.auth.token);
	const navigate = useNavigate();
	const [register, { isLoading }] = useRegisterMutation();
	const [values, setValues] = useState({ name: '', email: '', password: '' });
	const [errors, setErrors] = useState<FieldErrors>({});
	const [formError, setFormError] = useState<string | null>(null);

	if (token) return <Navigate to="/" replace />;

	async function onSubmit(e: FormEvent) {
		e.preventDefault();
		setFormError(null);
		const found = validateRegister(values);
		setErrors(found);
		if (Object.keys(found).length > 0) return;
		const result = await register({ name: values.name.trim(), email: values.email.trim(), password: values.password });
		if (!('error' in result)) return navigate('/', { replace: true });
		const parsed = parseApiError(result.error);
		const fieldErrors = parsed.code === 'validation_error' ? serverFieldErrors(parsed.details) : {};
		if (Object.keys(fieldErrors).length > 0) setErrors(fieldErrors);
		else setFormError(errorMessage(parsed));
	}

	return (
		<main className="page page--narrow">
			<h1>Sign up</h1>
			<form className="form" onSubmit={onSubmit} noValidate>
				{formError && <p role="alert" className="form__error">{formError}</p>}
				<TextField label="Name" autoComplete="name" value={values.name} error={errors.name} onChange={(e) => setValues({ ...values, name: e.target.value })} />
				<TextField label="Email" type="email" autoComplete="email" value={values.email} error={errors.email} onChange={(e) => setValues({ ...values, email: e.target.value })} />
				<TextField label="Password" type="password" autoComplete="new-password" value={values.password} error={errors.password} onChange={(e) => setValues({ ...values, password: e.target.value })} />
				<button type="submit" className="button button--primary" disabled={isLoading}>Sign up</button>
			</form>
			<p>
				Already have an account? <Link to="/login">Log in</Link>
			</p>
		</main>
	);
}
