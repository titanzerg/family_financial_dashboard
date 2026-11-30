import { useIsDesktop } from '../../components/useIsDesktop'
import MonthTable from './MonthTable'
import MonthView from './MonthView'

/** Balances screen: the month table on desktop, one month at a time on mobile. */
export default function BalancesPage() {
  return useIsDesktop() ? <MonthTable /> : <MonthView />
}
