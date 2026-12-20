import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AlertCircle, Check, ShieldCheck, X } from 'lucide-react';

import { AuthLayout } from '../../../components/AuthLayout';
import { Button, Card, Notice } from '../../../components/brand';
import { getCurrentStaff } from '../../../lib/auth';
import { devAppsAllowed } from '../../../lib/connect/apps';
import { authorizeQuery, logText, readAuthorize, type AuthorizeRequest } from '../../../lib/connect/oauth';
import { ALLOW_PATH, ANALYSIS_PAGE, loginThenAllow } from '../../../lib/connect/paths';
import { ROLE_LABELS } from '../../../lib/roles';
import { myAnalysisAccess } from '../../../lib/services/analysis-access';
import { ADMIN_URL } from '../../../lib/site';
import { createClient } from '../../../lib/supabase/server';

// The Allow screen of the analysis connector. Claude (or Ankush OS, see lib/connect/apps.ts) opens it in the person's
// browser when they connect; the person signs in to the staff portal as always and presses Allow. The page lives under /auth, which the session proxy
// lets through, so it asks for the sign-in itself (and comes back here after it).

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'My Fit Brain' };

type Search = Record<string, string | string[] | undefined>;

const SEES = ['Purchases, payments, calls, sessions and the team’s work', 'A client as a name and the last 4 digits of the number'];
const NEVER = ['Reports, answers, notes or full phone numbers', 'Adding or changing anything: it can only read'];

function Message({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <AuthLayout>
      <h1 className="m-0 text-[28px] font-semibold leading-[1.2] text-teal sm:text-[32px]">{title}</h1>
      <div className="mt-3 space-y-3 text-[16px] leading-6 text-ink-soft">{children}</div>
    </AuthLayout>
  );
}

/** The request again as hidden fields, so the two buttons post exactly what was asked. */
function RequestFields({ request }: { request: AuthorizeRequest }) {
  const fields = [...new URLSearchParams(authorizeQuery(request)).entries()];
  return (
    <>
      {fields.map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
    </>
  );
}

export default async function AllowPage({ searchParams }: { searchParams: Promise<Search> }) {
  const params = await searchParams;
  const all = (name: string): string[] => {
    const value = params[name];
    return value === undefined ? [] : Array.isArray(value) ? value : [value];
  };
  const read = readAuthorize(all, { base: ADMIN_URL, dev: devAppsAllowed() });

  if (!read.ok && read.kind === 'stop') {
    // Server log only: which app asked and where it wanted the code sent. Neither is a secret; it is how we find out
    // that a real app names itself differently from what the closed list expects.
    console.warn(`[analysis sign-in] refused, not an app on the list: client_id=${logText(all('client_id')[0])} redirect_uri=${logText(all('redirect_uri')[0])}`);
    return (
      <Message title="This sign-in link cannot be used">
        <p>It does not come from an app we allow.</p>
        <p>If you were adding the My Fit Brain connector in Claude, remove it there and add it again with the address from the staff portal. In any other app, ask the My Fit Brain team.</p>
      </Message>
    );
  }
  // An app we know sent a request we cannot serve: it gets the reason back.
  if (!read.ok) redirect(read.url);
  const { request } = read;

  const staff = await getCurrentStaff();
  if (!staff) {
    const db = await createClient();
    const { data } = await db.auth.getClaims();
    // Not signed in: the login page, then back here. (Signed in with a login that is not an active staff member: no loop.)
    if (!data?.claims?.sub) redirect(loginThenAllow(authorizeQuery(request)));
    return (
      <Message title="This login cannot be used here">
        <p>You are signed in, but not as an active My Fit Brain staff member. Ask a super admin.</p>
      </Message>
    );
  }

  const { profile } = staff;
  const allowed = await myAnalysisAccess();
  const app = request.app.name;

  return (
    <AuthLayout>
      <h1 className="m-0 text-[28px] font-semibold leading-[1.2] text-teal sm:text-[32px]">
        {allowed ? `Allow ${app} to read My Fit Brain’s numbers?` : 'You do not have analysis access'}
      </h1>
      <p className="mt-2 text-[15px] leading-6 text-ink-soft">
        Signed in as <span className="font-semibold text-ink">{profile.full_name}</span> ({ROLE_LABELS[profile.role]}).
      </p>

      {all('failed').length > 0 && allowed && (
        <Notice variant="error" role="alert" icon={<AlertCircle size={18} strokeWidth={2} className="text-coral-deep" />} className="mt-5">
          That did not work. Please press Allow again.
        </Notice>
      )}

      {allowed ? (
        <>
          <Card className="mt-6 p-5" shadow={false}>
            <p className="m-0 text-[14px] font-semibold text-teal">{app} will be able to read</p>
            <ul className="mt-2 space-y-2">
              {SEES.map((text) => (
                <li key={text} className="flex gap-2.5 text-[15px] leading-5.5 text-ink-soft">
                  <Check size={18} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0 text-teal" />
                  <span>{text}</span>
                </li>
              ))}
            </ul>
            <p className="mb-0 mt-4 text-[14px] font-semibold text-teal">Never</p>
            <ul className="mt-2 space-y-2">
              {NEVER.map((text) => (
                <li key={text} className="flex gap-2.5 text-[15px] leading-5.5 text-ink-soft">
                  <X size={18} strokeWidth={2} aria-hidden className="mt-0.5 shrink-0 text-teal" />
                  <span>{text}</span>
                </li>
              ))}
            </ul>
          </Card>

          <Notice variant="info" icon={<ShieldCheck size={18} strokeWidth={2} />} className="mt-4">
            Press Allow only if you just connected My Fit Brain in your own {app}.
          </Notice>

          <form method="post" action={ALLOW_PATH} className="mt-6 flex flex-col gap-3 sm:flex-row-reverse">
            <RequestFields request={request} />
            <Button type="submit" name="decision" value="allow" className="sm:flex-1">
              Allow
            </Button>
            <Button type="submit" name="decision" value="cancel" variant="secondary" className="sm:flex-1">
              Cancel
            </Button>
          </form>

          <p className="mt-6 border-t border-sand pt-5 text-[14px] leading-5.5 text-ink-muted">
            You can disconnect at any time in the staff portal: Analysis (<span className="break-all">{ADMIN_URL}{ANALYSIS_PAGE}</span>).
          </p>
        </>
      ) : (
        <>
          <p className="mt-5 text-[16px] leading-6 text-ink-soft">
            A super admin can switch it on for you in Admin → Team. Then connect again from {app}.
          </p>
          <form method="post" action={ALLOW_PATH} className="mt-6">
            <RequestFields request={request} />
            <Button type="submit" name="decision" value="cancel" variant="secondary" fullWidth>
              Go back to {app}
            </Button>
          </form>
        </>
      )}
    </AuthLayout>
  );
}
