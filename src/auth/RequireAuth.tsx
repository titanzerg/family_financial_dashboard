import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { unwrap } from '../api/errors';
import { t } from '../strings';
import { useAuth } from './AuthProvider';
import { Button } from '../components/Button';
import { CenteredMessage } from '../components/CenteredMessage';

export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading, signOut } = useAuth();
  const location = useLocation();
  const membership = useQuery({
    queryKey: ['membership', user?.id],
    enabled: Boolean(user),
    queryFn: async () => {
      const rows = unwrap(await supabase.from('allowed_emails').select('email').limit(1));
      return (rows as unknown[]).length > 0;
    },
    staleTime: Infinity,
  });

  if (loading) return <CenteredMessage>{t.states.loading}</CenteredMessage>;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (membership.isPending) return <CenteredMessage>{t.states.loading}</CenteredMessage>;
  if (membership.isError)
    return (
      <CenteredMessage>
        <p>{t.states.loadFailed}</p>
        <Button onClick={() => membership.refetch()}>{t.actions.retry}</Button>
      </CenteredMessage>
    );
  if (!membership.data)
    return (
      <CenteredMessage>
        <p className="font-semibold">{t.auth.notAllowed}</p>
        <p className="text-sm text-stone-500">{user.email}</p>
        <p className="text-sm text-stone-500">{t.auth.notAllowedHint}</p>
        <Button variant="secondary" onClick={signOut}>{t.actions.signOut}</Button>
      </CenteredMessage>
    );
  return <>{children}</>;
}
