import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { APP_VERSION } from '../../../shared/constants';
import { Button, ErrorText, Field, errMsg } from '../components/ui';
import { onAuthFailure } from '../lib/api';
import { initAuth, resolveStage, supabase, type AuthStage } from '../lib/auth';

export function AuthGate({ children }: { children: ReactNode }) {
  const [stage, setStage] = useState<AuthStage>('loading');
  const [requireMfa, setRequireMfa] = useState(true);
  const [fatal, setFatal] = useState<string | null>(null);
  const qc = useQueryClient();

  useEffect(() => {
    let unsub: (() => void) | undefined;
    initAuth()
      .then(async ({ client, config }) => {
        setRequireMfa(config.requireMfa);
        const { data } = await client.auth.getSession();
        setStage(await resolveStage(data.session, config.requireMfa));
        const sub = client.auth.onAuthStateChange(async (_e, session) => {
          // Defer: supabase-js forbids awaiting auth calls inside this callback.
          setTimeout(async () => setStage(await resolveStage(session, config.requireMfa)), 0);
        });
        unsub = () => sub.data.subscription.unsubscribe();
      })
      .catch((e) => {
        setFatal(errMsg(e));
        setStage('error');
      });
    const off = onAuthFailure(async (e) => {
      if (e.code === 'MFA_REQUIRED') setStage('mfa-verify');
      else {
        await supabase().auth.signOut({ scope: 'local' }).catch(() => {});
        qc.clear();
        setStage('signed-out');
      }
    });
    return () => {
      unsub?.();
      off();
    };
  }, [qc]);

  useEffect(() => {
    if (stage !== 'ready') document.title = `Photo Studio — v${APP_VERSION}`;
  }, [stage]);

  if (stage === 'ready') return <>{children}</>;
  return (
    <div className="signin">
      <div className="signin-box">
        <div className="brand">
          Photo Studio <span className="version">v{APP_VERSION}</span>
        </div>
        {stage === 'loading' && <p className="muted">Checking your session…</p>}
        {stage === 'error' && <ErrorText>{fatal ?? "Couldn't check your session. Reload the page to try again."}</ErrorText>}
        {stage === 'signed-out' && <EmailStep />}
        {stage === 'mfa-enroll' && <EnrollStep onDone={() => setStage('ready')} />}
        {stage === 'mfa-verify' && <VerifyStep onDone={() => setStage('ready')} />}
        {stage !== 'signed-out' && stage !== 'loading' && requireMfa && (
          <button className="link-btn muted" onClick={() => supabase().auth.signOut()}>
            Use a different account
          </button>
        )}
      </div>
    </div>
  );
}

function EmailStep() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (sent)
    return (
      <>
        <h1>Check your email</h1>
        <p className="muted">
          We sent a sign-in link to <strong style={{ color: 'var(--text)' }}>{email}</strong>. Open it on this device. The link works once and expires in an hour.
        </p>
        <button className="link-btn" onClick={() => setSent(false)}>
          Use a different email
        </button>
      </>
    );
  return (
    <form
      style={{ display: 'grid', gap: 18 }}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const { error } = await supabase().auth.signInWithOtp({
          email: email.trim(),
          options: { shouldCreateUser: false, emailRedirectTo: window.location.origin },
        });
        setBusy(false);
        // Supabase answers the same way for unknown emails, so this never reveals who may sign in.
        if (error && !/signups not allowed|user not found/i.test(error.message)) setError(error.message);
        else setSent(true);
      }}
    >
      <h1>Sign in</h1>
      <p className="muted">Enter your email and we'll send you a sign-in link.</p>
      <Field label="Email" htmlFor="email" error={error}>
        <input id="email" className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Button variant="primary" size="large" type="submit" busy={busy}>
        Send sign-in link
      </Button>
    </form>
  );
}

function CodeForm({ onSubmit, label }: { onSubmit: (code: string) => Promise<void>; label: string }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      style={{ display: 'grid', gap: 14 }}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await onSubmit(code.replace(/\s/g, ''));
        } catch (err) {
          setError(/invalid/i.test(errMsg(err)) ? "That code didn't match. Check your authenticator app and try the newest code." : errMsg(err));
          setBusy(false);
        }
      }}
    >
      <Field label="6-digit code" htmlFor="code" error={error}>
        <input id="code" className="input num" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required value={code} onChange={(e) => setCode(e.target.value)} />
      </Field>
      <Button variant="primary" size="large" type="submit" busy={busy}>
        {label}
      </Button>
    </form>
  );
}

function EnrollStep({ onDone }: { onDone: () => void }) {
  const [factor, setFactor] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    (async () => {
      const sb = supabase();
      // Clean up an unfinished enrolment from an earlier attempt.
      const { data: list } = await sb.auth.mfa.listFactors();
      for (const f of list?.all ?? []) if (f.status === 'unverified') await sb.auth.mfa.unenroll({ factorId: f.id });
      const { data, error } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: `Photo Studio ${new Date().toISOString().slice(0, 10)}` });
      if (error || !data) return setError(error?.message ?? 'Could not start set-up.');
      setFactor({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
    })();
  }, []);
  return (
    <>
      <h1>Set up your authenticator app</h1>
      <p className="muted">Photo Studio holds photos of your face, so every sign-in needs a code from an authenticator app. Scan this code, then enter the 6 digits it shows.</p>
      {error && <ErrorText>{error}</ErrorText>}
      {factor && (
        <>
          <img className="qr" src={factor.qr} alt="QR code for your authenticator app" width={200} height={200} />
          <details>
            <summary className="small muted">Can't scan? Enter the key by hand</summary>
            <code className="small" style={{ overflowWrap: 'anywhere' }}>{factor.secret}</code>
          </details>
          <CodeForm
            label="Turn on two-step sign-in"
            onSubmit={async (code) => {
              const { error } = await supabase().auth.mfa.challengeAndVerify({ factorId: factor.id, code });
              if (error) throw error;
              onDone();
            }}
          />
        </>
      )}
    </>
  );
}

function VerifyStep({ onDone }: { onDone: () => void }) {
  return (
    <>
      <h1>Enter your code</h1>
      <p className="muted">Open your authenticator app and enter the 6-digit code for Photo Studio.</p>
      <CodeForm
        label="Continue"
        onSubmit={async (code) => {
          const sb = supabase();
          const { data } = await sb.auth.mfa.listFactors();
          const totp = data?.totp?.[0];
          if (!totp) throw new Error('No authenticator is set up for this account.');
          const { error } = await sb.auth.mfa.challengeAndVerify({ factorId: totp.id, code });
          if (error) throw error;
          onDone();
        }}
      />
    </>
  );
}
