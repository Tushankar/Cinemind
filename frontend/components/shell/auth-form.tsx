'use client';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { UserDto } from '@shared/contracts';
import { Button } from '@/components/arc/button/button';
import buttonStyles from '@/components/arc/button/button.module.css';
import { EmailIcon, ErrorIcon, GoogleLogo, HideIcon, InfoIcon, NameIcon, PasswordIcon, ShowIcon, type AppIcon } from '@/components/icons';
import { cn } from '@/lib/cn';
import { useMediaQuery } from '@/hooks/use-media-query';
import { ApiError, post, query } from '@/lib/api';
import { useAuthOptions, usePosterWall } from '@/lib/queries';
import { guessRegion } from '@/lib/region';
import { GlassPane } from '../glass/pane';
import { PosterWall } from '../onboarding/poster-wall';
import { Brand } from './brand';
import { MIN_PASSWORD, PasswordMeter } from './password-meter';

/** Only paths on this site. Anything else in ?next could send someone elsewhere after signing in. */
const safeNext = (next: string | null) => (next && /^\/(?![/\\])/.test(next) ? next : '/for-you');

/** Why the server sent someone back from Google without signing them in. */
const FROM_GOOGLE: Record<string, string> = {
  link: 'You already have an account with this email. Sign in with your password once, and Google will work from then on.',
  cancelled: 'Google sign-in was cancelled. Try again, or use your email.',
  expired: 'That sign-in took too long. Please try again.',
  closed: 'Registration is closed. This CineMind already has an owner.',
  failed: 'Google could not sign you in. Try again, or use your email.',
};

/** A plain link, because the server has to take the whole page to Google. The region is a guess from this device, for people who turn out to be new. */
const GoogleButton = ({ next }: { next: string | null }) => (
  <a
    href={`/api/v1/auth/google${query({ next })}`}
    onClick={(e) => (e.currentTarget.href = `/api/v1/auth/google${query({ next, region: guessRegion() })}`)}
    className={cn(buttonStyles.button, buttonStyles.secondary, buttonStyles.lg, 'press w-full')}
  >
    <GlassPane />
    <GoogleLogo />
    Continue with Google
  </a>
);

const Lead = ({ icon: Icon }: { icon: AppIcon }) => <Icon aria-hidden size={19} className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-secondary" />;

export function AuthForm({ mode }: { mode: 'login' | 'register' }) {
  const register = mode === 'register';
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get('next'));
  const google = params.get('google') ?? '';
  const notice = Object.hasOwn(FROM_GOOGLE, google) ? FROM_GOOGLE[google] : null;
  const client = useQueryClient();
  const { data: wall } = usePosterWall();
  const { data: options } = useAuthOptions();
  const wide = useMediaQuery('(min-width: 860px)');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [show, setShow] = useState(false);
  const [password, setPassword] = useState('');

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = Object.fromEntries(new FormData(e.currentTarget));
    const region = register ? guessRegion() : null;
    setBusy(true);
    setError(null);
    try {
      const { user: me } = await post<{ user: UserDto }>(`/auth/${mode}`, { ...form, ...(region && { region }) });
      client.clear();
      client.setQueryData(['me'], me);
      router.replace(me.onboardingStatus === 'not_started' ? '/onboarding' : next);
    } catch (err) {
      const details = err instanceof ApiError && Array.isArray(err.details) ? (err.details as { message?: string }[]).map((d) => d.message).filter(Boolean).join('. ') : '';
      setError(details || (err instanceof Error ? err.message : 'Something went wrong. Try again.'));
      setBusy(false);
    }
  };

  return (
    <main className="relative isolate grid min-h-dvh grid-cols-1 content-between gap-y-8 overflow-hidden px-3 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] md:content-stretch md:gap-x-10 md:px-12 md:py-10 xl:px-20">
      {wall && wall.length > 0 && <PosterWall titles={wall.map((path) => ({ id: path, title: '', posterPath: path, mediaType: 'movie' }))} columns={wide ? 9 : 5} className="absolute inset-y-0 -inset-x-[14%] -z-20 md:-inset-x-6" />}
      {/* Darkens the artwork under the words so they stay readable. The side with the form keeps its colour, because glass needs something behind it. */}
      <div aria-hidden className="absolute inset-0 -z-10 bg-linear-to-b from-background/60 via-background/80 via-30% to-background/30 md:bg-linear-to-r md:from-background/92 md:via-background/72 md:via-42% md:to-background/25" />
      <section className="flex flex-col justify-between gap-8 px-1 md:px-0">
        <Brand className="rise" />
        <div className="rise max-w-[36rem]" style={{ '--i': 1 } as React.CSSProperties}>
          <h1 className="text-[length:var(--text-4xl)] leading-[1.05] md:text-[length:var(--text-5xl)]">Something good to watch, from anywhere in the world.</h1>
          <p className="mt-3 max-w-[46ch] text-foreground md:mt-5 md:text-[length:var(--text-lg)]">CineMind learns from every film and series you rate, and tells you what each reaction taught it.</p>
        </div>
      </section>
      <form onSubmit={(e) => void submit(e)} className="glass-host rise-solid grid w-full max-w-[29rem] grid-cols-1 gap-5 self-center justify-self-center rounded-[2rem] p-6 shadow-(--shadow-floating) md:p-9" style={{ '--i': 3 } as React.CSSProperties}>
        <GlassPane kind="panel" />
        <h2 className="text-[length:var(--text-2xl)]">{register ? 'Create your account' : 'Sign in'}</h2>
        {notice && !error && (
          <p role={google === 'link' ? 'status' : 'alert'} className="flex gap-3 rounded-panel bg-(--glass-tint) px-4 py-3 text-[length:var(--text-sm)]">
            {google === 'link' ? <InfoIcon aria-hidden size={20} weight="fill" className="shrink-0 text-accent" /> : <ErrorIcon aria-hidden size={20} weight="fill" className="shrink-0 text-danger" />}
            {notice}
          </p>
        )}
        {/* Shown until the server says it is not set up, so the form does not jump on the way in. */}
        {options?.google !== false && (
          <>
            <GoogleButton next={params.get('next') && next} />
            <div className="flex items-center gap-4 text-[length:var(--text-sm)] text-secondary before:h-px before:flex-1 before:bg-(--glass-edge) after:h-px after:flex-1 after:bg-(--glass-edge)">or use your email</div>
          </>
        )}
        {register && (
          <label className="grid gap-2 text-[length:var(--text-sm)] font-medium">
            Your name
            <span className="relative"><Lead icon={NameIcon} /><input className="field pl-12 font-normal" name="displayName" placeholder="What should we call you?" required maxLength={60} autoComplete="name" /></span>
          </label>
        )}
        <label className="grid gap-2 text-[length:var(--text-sm)] font-medium">
          Email
          <span className="relative"><Lead icon={EmailIcon} /><input className="field pl-12 font-normal" name="email" type="email" placeholder="you@example.com" required autoComplete="email" inputMode="email" /></span>
        </label>
        <div className="grid grid-cols-1 gap-2 text-[length:var(--text-sm)] font-medium">
          <label htmlFor="password">Password</label>
          <div className="relative">
            <Lead icon={PasswordIcon} />
            <input id="password" className="field px-12 font-normal" name="password" type={show ? 'text' : 'password'} placeholder={register ? 'Make it hard to guess' : 'Enter your password'} required minLength={register ? MIN_PASSWORD : 1} autoComplete={register ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby={register ? 'password-hint' : undefined} />
            <button type="button" aria-label="Show password" aria-pressed={show} onClick={() => setShow(!show)} className="press absolute inset-y-0 right-0 grid w-12 place-items-center text-quiet hover:text-foreground">
              <AnimatePresence initial={false} mode="popLayout">
                <motion.span key={String(show)} aria-hidden initial={{ opacity: 0, scaleY: 0.2 }} animate={{ opacity: 1, scaleY: 1 }} exit={{ opacity: 0, scaleY: 0.2 }} transition={{ duration: 0.14 }}>{show ? <HideIcon size={20} /> : <ShowIcon size={20} />}</motion.span>
              </AnimatePresence>
            </button>
          </div>
          {register && <PasswordMeter id="password-hint" password={password} />}
        </div>
        {error && <p role="alert" className="fade flex gap-3 rounded-panel bg-(--glass-tint) px-4 py-3 text-[length:var(--text-sm)]"><ErrorIcon aria-hidden size={20} weight="fill" className="shrink-0 text-danger" />{error}</p>}
        <Button size="lg" type="submit" loading={busy}>{register ? 'Create account' : 'Sign in'}</Button>
        <p className="text-center text-[length:var(--text-sm)] text-secondary">
          {register ? 'Already have an account? ' : 'First time here? '}
          <Link className="link" href={register ? '/login' : '/register'}>{register ? 'Sign in' : 'Create your account'}</Link>
        </p>
      </form>
    </main>
  );
}
