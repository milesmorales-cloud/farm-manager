import {
  AlertTriangle,
  Beef,
  Bell,
  Egg,
  Milk,
  Pill,
  Sprout,
  Syringe,
  Tag,
  Tractor,
  Wallet,
  Wheat,
  type LucideIcon,
} from 'lucide-react';

export type FarmIconName =
  | 'cow'
  | 'livestock'
  | 'sprout'
  | 'farming'
  | 'milk'
  | 'egg'
  | 'wheat'
  | 'syringe'
  | 'pill'
  | 'tractor'
  | 'wallet'
  | 'bell'
  | 'alert';

const ICON_MAP: Record<FarmIconName, LucideIcon> = {
  cow: Beef,
  livestock: Beef,
  sprout: Sprout,
  farming: Sprout,
  milk: Milk,
  egg: Egg,
  wheat: Wheat,
  syringe: Syringe,
  pill: Pill,
  tractor: Tractor,
  wallet: Wallet,
  bell: Bell,
  alert: AlertTriangle,
};

export interface CategoryIconOption {
  key: FarmIconName;
  label: string;
}

// eslint-disable-next-line react-refresh/only-export-components
export const CATEGORY_ICON_OPTIONS: ReadonlyArray<CategoryIconOption> = [
  { key: 'cow', label: 'Livestock' },
  { key: 'sprout', label: 'Farming' },
  { key: 'milk', label: 'Dairy' },
  { key: 'egg', label: 'Poultry & Eggs' },
  { key: 'wheat', label: 'Grain & Harvest' },
  { key: 'syringe', label: 'Vaccines & Vet' },
  { key: 'pill', label: 'Medicine & Feed' },
  { key: 'tractor', label: 'Machinery' },
  { key: 'wallet', label: 'Finance' },
  { key: 'bell', label: 'Reminders' },
  { key: 'alert', label: 'Losses & Alerts' },
];

export interface FarmIconProps {
  name?: string | null;
  className?: string;
}

export function FarmIcon({ name, className = 'h-5 w-5' }: FarmIconProps) {
  const normalized = name?.trim().toLowerCase() as FarmIconName | undefined;
  const IconComponent = (normalized && ICON_MAP[normalized]) || Tag;
  return <IconComponent className={className} aria-hidden="true" />;
}
