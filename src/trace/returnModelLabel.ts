import type { ReturnModel } from '../state/returnModel'

export function returnModelLabel(model: ReturnModel): string {
  if (model === 'historical') return 'Return model: Historical returns (US S&P 500 1872–2025)'
  if (model === 'both') return 'Return model: Both. Assumed and historical returns, one tab each'
  return 'Return model: Assumed returns'
}
