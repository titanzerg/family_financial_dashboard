import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { useQueryClient } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'

export interface AuthUser {
  id: string
  email: string
}
interface AuthState {
  user: AuthUser | null
  loading: boolean
  signOut(): Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

/**
 * Local development only: sign in automatically with the test account from .env.local
 * (VITE_DEV_LOGIN_EMAIL / VITE_DEV_LOGIN_PASSWORD). Never runs in a production build.
 */
async function devAutoLogin(): Promise<boolean> {
  if (!import.meta.env.DEV) return false
  const email = import.meta.env.VITE_DEV_LOGIN_EMAIL as string | undefined
  const password = import.meta.env.VITE_DEV_LOGIN_PASSWORD as string | undefined
  if (!email || !password) return false
  const { error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) console.warn('Dev auto-login failed:', error.message)
  return !error
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const qc = useQueryClient()

  useEffect(() => {
    let cancelled = false
    const apply = (s: Session | null) => {
      if (cancelled) return
      setSession(s)
      setLoading(false)
    }
    supabase.auth.getSession()
      .then(async ({ data }) => {
        if (!data.session && (await devAutoLogin())) return // onAuthStateChange applies the new session
        apply(data.session)
      })
      .catch((e: unknown) => {
        // never stay on the loading screen: treat as signed out (the login page lets them retry)
        console.warn('getSession failed:', e)
        apply(null)
      })
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      // defer to avoid calling supabase inside the auth callback
      setTimeout(() => apply(s), 0)
    })
    return () => {
      cancelled = true
      sub.subscription.unsubscribe()
    }
  }, [])

  const value = useMemo<AuthState>(
    () => ({
      user: session ? { id: session.user.id, email: session.user.email ?? '' } : null,
      loading,
      signOut: async () => {
        await supabase.auth.signOut()
        qc.clear()
      },
    }),
    [session, loading, qc],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
