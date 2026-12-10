import { useEffect, useRef, type ReactNode } from 'react';

interface SpatialCardProps {
  children: ReactNode;
  className?: string;
  tiltIntensity?: 'none' | 'subtle' | 'standard';
  spotlight?: boolean;
  onClick?: () => void;
}

export function SpatialCard({
  children,
  className = '',
  tiltIntensity = 'standard',
  spotlight = true,
  onClick,
}: SpatialCardProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    const el = cardRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const nx = (x / rect.width) * 2 - 1;
    const ny = (y / rect.height) * 2 - 1;

    const maxDeg =
      tiltIntensity === 'standard' ? 2.6 : tiltIntensity === 'subtle' ? 1.15 : 0;

    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      if (!cardRef.current) return;
      cardRef.current.style.setProperty('--spot-x', `${x.toFixed(1)}px`);
      cardRef.current.style.setProperty('--spot-y', `${y.toFixed(1)}px`);
      cardRef.current.style.setProperty('--spot-opacity', spotlight ? '1' : '0');
      if (maxDeg > 0) {
        const tiltX = (-ny * maxDeg).toFixed(2);
        const tiltY = (nx * maxDeg).toFixed(2);
        cardRef.current.style.setProperty('--tilt-x', `${tiltX}deg`);
        cardRef.current.style.setProperty('--tilt-y', `${tiltY}deg`);
      } else {
        cardRef.current.style.setProperty('--tilt-x', '0deg');
        cardRef.current.style.setProperty('--tilt-y', '0deg');
      }
    });
  };

  const handlePointerLeave = () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    const el = cardRef.current;
    if (!el) return;
    el.style.setProperty('--spot-opacity', '0');
    el.style.setProperty('--tilt-x', '0deg');
    el.style.setProperty('--tilt-y', '0deg');
  };

  return (
    <div
      ref={cardRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      onClick={onClick}
      className={`spatial-card surface-tactile rounded-xl ${className}`}
    >
      {spotlight && (
        <>
          <div className="spatial-card-spotlight" aria-hidden="true" />
          <div className="spatial-card-rim" aria-hidden="true" />
        </>
      )}
      <div className="relative z-10 h-full">{children}</div>
    </div>
  );
}
