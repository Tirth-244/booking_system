import { useEffect, useRef, useState } from 'react';

// Display-only countdown. Uses the server's clock (serverTime) to correct for
// a wrong local clock. The SERVER still enforces expiry; this is just UX.
export default function CountdownTimer({ expiresAt, serverTime, onExpire }) {
  const offsetRef = useRef(0);
  const [remainingMs, setRemainingMs] = useState(null);
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  useEffect(() => {
    offsetRef.current = new Date(serverTime).getTime() - Date.now();
    const expiry = new Date(expiresAt).getTime();
    let fired = false;
    const tick = () => {
      const left = Math.max(0, expiry - (Date.now() + offsetRef.current));
      setRemainingMs(left);
      if (left === 0 && !fired) {
        fired = true;
        onExpireRef.current?.();
      }
    };
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [expiresAt, serverTime]);

  if (remainingMs === null) return null;
  const totalSeconds = Math.ceil(remainingMs / 1000);
  const mm = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const ss = String(totalSeconds % 60).padStart(2, '0');
  return (
    <div className={`countdown ${totalSeconds <= 60 ? 'countdown-urgent' : ''}`} role="timer" aria-live="polite">
      Seats held for <strong>{mm}:{ss}</strong>
    </div>
  );
}
