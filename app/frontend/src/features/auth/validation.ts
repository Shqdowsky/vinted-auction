export type FieldErrors = Partial<Record<'name' | 'email' | 'password', string>>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateLogin(v: { email: string; password: string }): FieldErrors {
	const errors: FieldErrors = {};
	if (!EMAIL.test(v.email.trim())) errors.email = 'Enter a valid email address.';
	if (!v.password) errors.password = 'Enter your password.';
	return errors;
}

export function validateRegister(v: { name: string; email: string; password: string }): FieldErrors {
	const errors: FieldErrors = {};
	const name = v.name.trim();
	if (name.length < 2 || name.length > 40) errors.name = 'Name must be 2-40 characters.';
	if (!EMAIL.test(v.email.trim())) errors.email = 'Enter a valid email address.';
	if (v.password.length < 8) errors.password = 'Password must be at least 8 characters.';
	return errors;
}
