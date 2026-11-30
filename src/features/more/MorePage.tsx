import { Link } from 'react-router-dom'
import { useAuth } from '../../auth/AuthProvider'
import { Button } from '../../components/Button'
import { t } from '../../strings'

export default function MorePage() {
  const { user, signOut } = useAuth()
  const link = 'flex min-h-14 items-center justify-between border-b border-stone-200 px-4 active:bg-stone-100'
  return (
    <div className="mx-auto max-w-xl px-3 py-4">
      <h1 className="mb-3 text-lg font-semibold">{t.nav.more}</h1>
      <div className="overflow-hidden rounded-xl bg-white">
        <Link className={link} to="/more/accounts"><span>จัดการบัญชี</span><span aria-hidden>›</span></Link>
        <Link className={link} to="/more/backup"><span>สำรอง / ส่งออก</span><span aria-hidden>›</span></Link>
      </div>
      <div className="mt-6 flex flex-col items-center gap-2">
        {user?.email && <p className="text-sm text-stone-500">{user.email}</p>}
        <Button variant="secondary" onClick={() => void signOut()}>{t.actions.signOut}</Button>
      </div>
    </div>
  )
}
