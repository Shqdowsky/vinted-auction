export function Placeholder({ title, message = 'Coming soon.' }: { title: string; message?: string }) {
	return (
		<main className="page container">
			<h1>{title}</h1>
			<p>{message}</p>
		</main>
	);
}
