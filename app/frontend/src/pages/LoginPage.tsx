import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAppSelector } from '../hooks/redux';
import { TextField } from '../components/TextField';
import { parseApiError } from '../lib/apiError';
import { errorMessage } from '../lib/errorMessages';
import { validateLogin, type FieldErrors } from '../features/auth/validation';
import { useLoginMutation } from '../lib/api';

export function LoginPage() {
	const token = useAppSelector((s) => s.auth.token);
	const navigate = useNavigate();
	const [login, { isLoading }] = useLoginMutation();
	const [values, setValues] = useState({ email: '', password: '' });
	const [errors, setErrors] = useState<FieldErrors>({});
	const [formError, setFormError] = useState<string | null>(null);

	if (token) return <Navigate to="/" replace />;

	async function onSubmit(e: FormEvent) {
		e.preventDefault();
		setFormError(null);
		const found = validateLogin(values);
		setErrors(found);
		if (Object.keys(found).length > 0) return;
		const result = await login({ email: values.email.trim(), password: values.password });
		if ('error' in result) setFormError(errorMessage(parseApiError(result.error)));
		else navigate('/', { replace: true });
	}

	return (
		<main className="page page--narrow">
			<h1>Log in</h1>
			<form className="form" onSubmit={onSubmit} noValidate>
				{formError && <p role="alert" className="form__error">{formError}</p>}
				<TextField label="Email" type="email" autoComplete="email" value={values.email} error={errors.email} onChange={(e) => setValues({ ...values, email: e.target.value })} />
				<TextField label="Password" type="password" autoComplete="current-password" value={values.password} error={errors.password} onChange={(e) => setValues({ ...values, password: e.target.value })} />
				<button type="submit" className="button button--primary" disabled={isLoading}>Log in</button>
			</form>
			<p>
				New here? <Link to="/register">Create an account</Link>
			</p>
		</main>
	);
}
