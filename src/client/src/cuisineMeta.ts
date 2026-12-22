export interface CuisineVisual {
  label: string;
  gradient: string;
  softBg: string;
  emoji: string;
  tagline: string;
}

export const CUISINE_VISUALS: Record<string, CuisineVisual> = {
  Biryani: {
    label: 'Biryani',
    gradient: 'from-amber-600 via-orange-600 to-red-700',
    softBg: 'bg-amber-50',
    emoji: '🍲',
    tagline: 'Slow-cooked & aromatic',
  },
  'South Indian': {
    label: 'South Indian',
    gradient: 'from-emerald-600 via-teal-600 to-green-700',
    softBg: 'bg-emerald-50',
    emoji: '🥞',
    tagline: 'Crisp dosas & filter coffee',
  },
  'North Indian': {
    label: 'North Indian',
    gradient: 'from-orange-500 via-amber-600 to-rose-700',
    softBg: 'bg-orange-50',
    emoji: '🍛',
    tagline: 'Rich curries & tandoor',
  },
  Chinese: {
    label: 'Chinese',
    gradient: 'from-rose-600 via-red-600 to-amber-700',
    softBg: 'bg-rose-50',
    emoji: '🍜',
    tagline: 'Wok-tossed noodles & bowls',
  },
  'Street Food': {
    label: 'Street Food',
    gradient: 'from-yellow-500 via-orange-500 to-red-600',
    softBg: 'bg-yellow-50',
    emoji: '🥟',
    tagline: 'Tangy chaats & rolls',
  },
  Desserts: {
    label: 'Desserts',
    gradient: 'from-pink-500 via-rose-500 to-fuchsia-700',
    softBg: 'bg-pink-50',
    emoji: '🍨',
    tagline: 'Sweet treats & classics',
  },
  Healthy: {
    label: 'Healthy',
    gradient: 'from-lime-600 via-emerald-600 to-teal-700',
    softBg: 'bg-lime-50',
    emoji: '🥗',
    tagline: 'Fresh bowls & light bites',
  },
  Seafood: {
    label: 'Seafood',
    gradient: 'from-sky-600 via-blue-600 to-indigo-700',
    softBg: 'bg-sky-50',
    emoji: '🦐',
    tagline: 'Coastal specials',
  },
};

export function getCuisineVisual(cuisine: string): CuisineVisual {
  return (
    CUISINE_VISUALS[cuisine] || {
      label: cuisine,
      gradient: 'from-orange-500 to-amber-600',
      softBg: 'bg-orange-50',
      emoji: '🍽️',
      tagline: 'Freshly prepared',
    }
  );
}

export function formatEtaRange(minutes: number): string {
  const low = Math.max(15, minutes - 3);
  const high = low + 5;
  return `${low}-${high} mins`;
}
