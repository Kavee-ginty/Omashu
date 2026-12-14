import { useEffect, useRef, useState, type ReactNode } from 'react';
import './landingIntro.css';

export function LandingIntro({ children }: { children: ReactNode }) {
  const [visible, setVisible] = useState(() =>
    typeof window === 'undefined' || !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  );
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    const finish = () => { if (active) setVisible(false); };
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onMotionChange = () => { if (motion?.matches) finish(); };
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') finish(); };
    // Never let an unavailable, blocked or stalled intro prevent entry.
    const timeout = window.setTimeout(finish, 5_000);
    motion?.addEventListener('change', onMotionChange);
    window.addEventListener('keydown', onKeyDown);
    videoRef.current?.play()?.catch(finish);
    return () => {
      active = false;
      window.clearTimeout(timeout);
      motion?.removeEventListener('change', onMotionChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [visible]);

  if (!visible) return <>{children}</>;

  return (
    <section className="landing-intro" aria-label="Welcome to Omashu">
      <video
        ref={videoRef}
        className="landing-intro-video"
        src="/videos/omashu-logo-intro-3s.mp4"
        autoPlay
        muted
        playsInline
        preload="auto"
        disablePictureInPicture
        aria-label="Omashu logo animation"
        onEnded={() => setVisible(false)}
        onError={() => setVisible(false)}
      />
      <button className="landing-intro-skip" type="button" onClick={() => setVisible(false)}>
        Skip intro
      </button>
    </section>
  );
}
