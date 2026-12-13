import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { toggleTheme, useTheme } from '../../lib/theme';
import BrandMark from '../../components/BrandMark';
import { Button } from '../../components/ui';

export default function AdminHeader() {
  const { user, signOut } = useAuth();
  const location = useLocation();
  const theme = useTheme();

  const isAssessments = location.pathname.startsWith('/admin/assessments');

  const navCls = (active: boolean) =>
    `inline-flex h-8 items-center whitespace-nowrap rounded-lg px-3 text-sm font-medium transition ${
      active
        ? 'bg-emerald-50 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-200'
        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-800'
    }`;

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-surface/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3">
        <div className="flex items-center gap-6">
          <Link to="/admin" className="flex items-center gap-2.5">
            <BrandMark className="h-8 w-8 shrink-0 shadow-sm" />
            <div>
              <p className="text-sm font-semibold leading-tight text-slate-800">Healthy 365 Assessment Portal</p>
              <p className="text-xs text-slate-500">Admin Console</p>
            </div>
          </Link>

          <nav className="flex items-center gap-1.5">
            <Link to="/admin" className={navCls(!isAssessments)}>
              Candidates
            </Link>
            <Link to="/admin/assessments" className={navCls(isAssessments)}>
              Assessments &amp; AI Studio
            </Link>
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {user?.email && <span className="hidden text-xs text-slate-500 md:inline">{user.email}</span>}
          <Button variant="secondary" size="sm" className="h-8 whitespace-nowrap" onClick={() => toggleTheme()}>
            {theme === 'dark' ? '☀ Light' : '☾ Dark'}
          </Button>
          <Button variant="secondary" size="sm" className="h-8 whitespace-nowrap" onClick={() => signOut()}>
            Sign out
          </Button>
        </div>
      </div>
    </header>
  );
}
