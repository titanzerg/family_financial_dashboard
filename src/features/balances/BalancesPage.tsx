import { useIsDesktop } from '../../components/useIsDesktop'
import { CenteredMessage } from '../../components/CenteredMessage'
import { t } from '../../strings'
import MonthView from './MonthView'

/** Desktop month table (Task 10) is not built yet. */
function MonthTablePlaceholder() {
  return <div data-testid="month-table-placeholder"><CenteredMessage>{t.wip}</CenteredMessage></div>
}

export default function BalancesPage() {
  return useIsDesktop() ? <MonthTablePlaceholder /> : <MonthView />
}
