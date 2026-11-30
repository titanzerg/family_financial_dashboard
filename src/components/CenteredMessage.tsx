import type { ReactNode } from 'react';

export function CenteredMessage({ children }: { children: ReactNode }) {
  return <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 p-6 text-center">{children}</div>;
}
