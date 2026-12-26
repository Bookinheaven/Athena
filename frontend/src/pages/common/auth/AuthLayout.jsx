import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { CalendarDays, Target, History } from 'lucide-react';
import ThemeToggle from '@/components/ThemeToggle/ThemeToggle';
import LoadingSpinner from '@/components/LoadingSpinner/LoadingSpinner';
import { useAuth } from '@contexts/AuthContext';
import { APP_CONFIG } from '@/config/branding';
import { resolveSafeRedirectPath } from '@/utils/authRedirect';

const SHOWCASE_PILLARS = [
  {
    icon: CalendarDays,
    title: 'Daily planning',
    description: 'Organize tasks, routines, and time blocks in one clear schedule.',
  },
  {
    icon: Target,
    title: 'Focused sessions',
    description: 'Run structured focus and break timers with distraction tracking.',
  },
  {
    icon: History,
    title: 'Session history',
    description: 'Review completed work, streaks, and daily outcomes over time.',
  },
];

const AuthLayout = () => {
  const { user, loading } = useAuth();
  const location = useLocation();

  const isIntentionalAuthFlow =
    location.state?.switchingAccount === true ||
    location.state?.addingAccount === true;

  if (loading && !isIntentionalAuthFlow) {
    return (
      <div className="min-h-full h-full w-full flex items-center justify-center bg-background text-foreground">
        <LoadingSpinner />
      </div>
    );
  }

  if (user?.id && !isIntentionalAuthFlow) {
    const destination = resolveSafeRedirectPath(location.state?.from, '/dashboard');
    return <Navigate to={destination} replace />;
  }

  return (
    <div className="min-h-full h-full w-full grid grid-cols-1 lg:grid-cols-12 bg-background text-foreground font-sans selection:bg-primary selection:text-primary-foreground">
      {/* Left Column: Restrained Product Showcase (Hidden on Mobile, Visible on Desktop) */}
      <div className="hidden lg:flex lg:col-span-5 xl:col-span-6 flex-col justify-between p-10 xl:p-14 bg-card text-card-foreground border-r border-border relative overflow-hidden select-none">
        {/* Subtle Theme-Aware Grid Pattern */}
        <div
          aria-hidden="true"
          className="absolute inset-0 text-foreground opacity-[0.035] bg-[linear-gradient(to_right,currentColor_1px,transparent_1px),linear-gradient(to_bottom,currentColor_1px,transparent_1px)] bg-[size:32px_32px] pointer-events-none"
        />

        {/* Top Brand Identity */}
        <div className="relative z-10 flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-primary text-primary-foreground font-bold flex items-center justify-center text-sm tracking-tighter shadow-xs">
            {APP_CONFIG.logoLetter}
          </div>
          <div className="flex flex-col">
            <span className="font-semibold text-sm tracking-tight text-foreground">
              {APP_CONFIG.name}
            </span>
            <span className="text-[11px] font-mono tracking-wider text-muted-foreground">
              {APP_CONFIG.version}
            </span>
          </div>
        </div>

        {/* Center Product Overview */}
        <div className="relative z-10 my-auto max-w-md py-12">
          <h1 className="text-3xl xl:text-4xl font-semibold tracking-tight text-foreground leading-[1.15]">
            {APP_CONFIG.tagline}
          </h1>

          <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
            {APP_CONFIG.description}
          </p>

          <ul className="mt-10 pt-8 border-t border-border/80 space-y-4">
            {SHOWCASE_PILLARS.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.title} className="flex items-start gap-3">
                  <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-foreground border border-border/60">
                    <Icon className="size-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-foreground">{item.title}</p>
                    <p className="text-xs text-muted-foreground leading-relaxed mt-0.5">
                      {item.description}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Bottom Copyright */}
        <div className="relative z-10 text-xs text-muted-foreground">
          <span>© {APP_CONFIG.year} {APP_CONFIG.company}</span>
        </div>
      </div>

      {/* Right Column: Form Workspace Area */}
      <div className="relative flex-1 lg:col-span-7 xl:col-span-6 flex flex-col justify-between p-6 sm:p-10 lg:p-14 min-h-full h-full overflow-y-auto bg-background text-foreground">
        {/* Top Workspace Bar */}
        <header className="w-full flex items-center justify-between select-none z-20">
          <div className="flex items-center gap-2.5 lg:hidden">
            <div className="w-8 h-8 rounded-lg bg-primary text-primary-foreground font-bold flex items-center justify-center text-sm tracking-tighter">
              {APP_CONFIG.logoLetter}
            </div>
            <span className="font-semibold text-base tracking-tight text-foreground">
              {APP_CONFIG.shortName}
            </span>
          </div>
          <div className="ml-auto flex items-center gap-3">
            <ThemeToggle className="p-2 rounded-lg border border-border bg-card text-muted-foreground hover:text-foreground hover:bg-secondary/60 motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer" />
          </div>
        </header>

        {/* Center Auth Outlet (Form Screen) */}
        <main className="flex-1 flex items-center justify-center py-8 sm:py-10 z-10">
          <div className="w-full max-w-sm mx-auto">
            <Outlet />
          </div>
        </main>

        {/* Minimal Footer */}
        <footer className="w-full text-center lg:text-left text-[11px] text-muted-foreground select-none">
          <span>{APP_CONFIG.name}</span>
        </footer>
      </div>
    </div>
  );
};

export default AuthLayout;
