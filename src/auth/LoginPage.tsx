import { useState } from 'react'
import { Navigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { t } from '../strings'
import { useAuth } from './AuthProvider'
import { Button } from '../components/Button'

export default function LoginPage() {
  const { user, loading } = useAuth()
  const [error, setError] = useState<string | null>(null)

  if (!loading && user) return <Navigate to="/" replace />

  const google = async () => {
    setError(null)
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin },
    })
    if (error) setError(`${t.auth.signInFailed}: ${error.message}`)
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-sm flex-col justify-center gap-6 px-4">
      <h1 className="text-center text-2xl font-bold">{t.appName}</h1>
      <Button onClick={google} className="w-full">{t.auth.signInGoogle}</Button>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </div>
  )
}
