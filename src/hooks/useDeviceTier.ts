import { useState, useEffect } from 'react';

export type DeviceTier = 'phone' | 'tablet' | 'desktop';

export function getDeviceTier(): DeviceTier {
  if (typeof window === 'undefined') return 'desktop';
  const width = window.innerWidth;
  if (width < 768) return 'phone';
  if (width < 1280) return 'tablet';
  return 'desktop';
}

export function useDeviceTier(): DeviceTier {
  const [tier, setTier] = useState<DeviceTier>(getDeviceTier);

  useEffect(() => {
    const handleResize = () => {
      setTier(getDeviceTier());
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  return tier;
}
