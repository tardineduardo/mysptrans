import { ResponseDashboard } from '../components/response-dashboard';

export default function HomePage()
{
  return (
    <div className="px-gutter mx-auto w-full max-w-5xl py-8 sm:py-12">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-4xl font-extrabold">Observatório</h1>
        <span className="text-muted text-sm">Visualização de respostas salvas</span>
      </header>
      <ResponseDashboard />
    </div>
  );
}
