export interface LossProductPricing {
  default_unit_price: number;
}

/**
 * Returns the auto-calculated estimated value string, or null when no
 * calculation applies (no product, or quantity not a valid positive number).
 */
export function calculateLossEstimatedValue(
  quantity: string,
  product: LossProductPricing | null | undefined,
): string | null {
  if (!product || !quantity.trim()) return null;
  const qty = Number(quantity);
  if (!Number.isFinite(qty) || qty <= 0) return null;
  return String(Math.round(qty * product.default_unit_price * 100) / 100);
}
