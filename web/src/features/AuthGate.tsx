import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { APP_VERSION } from '../../../shared/constants';
import { Button, ErrorText, Field, errMsg } from '../components/ui';
import { onAuthFailure } from '../lib/api';
import { authState, canSetUpHere, setupAccount, signIn, signOut, startAuthenticator, verifyCode, type AuthStage } from '../lib/auth';

export function AuthGate({ children }: { children: ReactNode }) {
  const [stage, setStage] = useState<AuthStage>('loading');
  const [requireMfa, setRequireMfa] = useState(true);
  const [setupNeeded, setSetupNeeded] = useState(false);
  const [setupInApp, setSetupInApp] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const qc = useQueryClient();

  useEffect(() => {
    authState()
      .then((s) => {
        setRequireMfa(s.requireMfa);
        setSetupNeeded(s.setupNeeded);
        setSetupInApp(s.setupInApp);
        setStage(s.stage);
      })
      .catch((e) => {
        setFatal(errMsg(e));
        setStage('error');
      });
    return onAuthFailure((e) => {
      if (e.code === 'MFA_REQUIRED') setStage('mfa-verify');
      else {
        qc.clear();
        setStage('signed-out');
      }
    });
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
        {stage === 'signed-out' && (setupNeeded ? setupInApp && canSetUpHere() ? <CreateAccount onNext={setStage} /> : <SetupNeeded inApp={setupInApp} /> : <PasswordStep onNext={setStage} desktop={setupInApp} />)}
        {stage === 'mfa-enroll' && <EnrollStep onDone={() => setStage('ready')} />}
        {stage === 'mfa-verify' && <VerifyStep onDone={() => setStage('ready')} />}
        {(stage === 'mfa-enroll' || stage === 'mfa-verify') && requireMfa && (
          <button
            className="link-btn muted"
            onClick={async () => {
              await signOut();
              setStage('signed-out');
            }}
          >
            Start over
          </button>
        )}
      </div>
    </div>
  );
}

function SetupNeeded({ inApp }: { inApp: boolean }) {
  return (
    <>
      <h1>Create your account first</h1>
      {inApp ? (
        <p className="muted">On the computer running Photo Studio, click its icon by the clock (or double-click Photo Studio.exe again). It opens this page ready to create your account.</p>
      ) : (
        <p className="muted">
          Photo Studio has no sign-up page. On the computer running it, open a terminal in the Photo Studio folder and run{' '}
          <code>docker compose exec -it app node dist/create-user.js</code> (or <code>npm run create-user</code> in development), choose a password,
          then reload this page.
        </p>
      )}
    </>
  );
}

function CreateAccount({ onNext }: { onNext: (s: AuthStage) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      style={{ display: 'grid', gap: 18 }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (password !== again) return setError("The two passwords don't match.");
        setBusy(true);
        setError(null);
        try {
          const r = await setupAccount(email.trim(), password);
          onNext(r.stage);
        } catch (err) {
          setError(errMsg(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <h1>Welcome to Photo Studio</h1>
      <p className="muted">Create your sign-in. It stays on this computer; nothing is sent anywhere. Next you'll add an authenticator app, because Photo Studio holds photos of your face.</p>
      <Field label="Email" htmlFor="email" hint="Your username. No email is ever sent.">
        <input id="email" className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Field label="Password" htmlFor="password" hint="At least 12 characters. A passphrase from your password manager is ideal.">
        <input id="password" className="input" type="password" autoComplete="new-password" minLength={12} required value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <Field label="Same password again" htmlFor="password2" error={error}>
        <input id="password2" className="input" type="password" autoComplete="new-password" required value={again} onChange={(e) => setAgain(e.target.value)} />
      </Field>
      <Button variant="primary" size="large" type="submit" busy={busy}>
        Create account
      </Button>
    </form>
  );
}

function PasswordStep({ onNext, desktop }: { onNext: (s: AuthStage) => void; desktop: boolean }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      style={{ display: 'grid', gap: 18 }}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const r = await signIn(email.trim(), password);
          setPassword('');
          onNext(r.stage);
        } catch (err) {
          setError(errMsg(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <h1>Sign in</h1>
      <Field label="Email" htmlFor="email">
        <input id="email" className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Field label="Password" htmlFor="password" error={error}>
        <input id="password" className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <Button variant="primary" size="large" type="submit" busy={busy}>
        Continue
      </Button>
      <p className="xs muted">
        {desktop
          ? 'Forgot it? On the computer running Photo Studio, right-click its icon by the clock and choose Reset sign-in. Your photos and settings are kept.'
          : 'Forgot it? Run the account command again on the computer running Photo Studio to set a new password.'}
      </p>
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
          setError(errMsg(err));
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
  const [factor, setFactor] = useState<{ qr: string; secret: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    startAuthenticator()
      .then(setFactor)
      .catch((e) => setError(errMsg(e)));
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
              await verifyCode(code);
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
          await verifyCode(code);
          onDone();
        }}
      />
    </>
  );
}
