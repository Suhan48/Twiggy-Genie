export function getCuisinePhoto(cuisine: string): string {
  const c = cuisine.toLowerCase();
  if (c.includes('biryani')) return '/images/biryani.jpg';
  if (c.includes('south')) return '/images/masala-dosa.jpg';
  if (c.includes('north')) return '/images/north-indian.jpg';
  if (c.includes('chinese')) return '/images/chinese.jpg';
  if (c.includes('street')) return '/images/street-food.jpg';
  if (c.includes('dessert')) return '/images/desserts.jpg';
  if (c.includes('healthy')) return '/images/healthy.jpg';
  if (c.includes('seafood')) return '/images/seafood.jpg';
  return '/images/dining-hero.jpg';
}

/**
 * Exact 1-to-1 dish photo mapping for all 47 unique base dishes in the Twiggy Genie dataset.
 * Strips variant suffixes like "(Regular)", "(Large)", "(Combo)", "(Special)" while keeping "(Coastal)".
 */
const EXACT_DISH_PHOTOS: Record<string, string> = {
  'aloo paratha': '/images/dishes/aloo-paratha.jpg',
  'bhel puri': '/images/dishes/bhel-puri.jpg',
  'butter chicken': '/images/north-indian.jpg',
  'chettinad chicken': '/images/dishes/chettinad-chicken.jpg',
  'chicken kathi roll': '/images/kathi-roll.jpg',
  'chilli paneer': '/images/dishes/chilli-paneer.jpg',
  'chocolate brownie': '/images/dishes/chocolate-brownie.jpg',
  'chole bhature': '/images/dishes/chole-bhature.jpg',
  'crab masala': '/images/dishes/crab-masala.jpg',
  'dabeli': '/images/dishes/dabeli.jpg',
  'dal makhani': '/images/paratha-dal.jpg',
  'egg biryani': '/images/dishes/egg-biryani.jpg',
  'egg fried rice': '/images/dishes/egg-fried-rice.jpg',
  'fish fry': '/images/dishes/fish-fry.jpg',
  'fruit custard': '/images/dishes/fruit-custard.jpg',
  'grilled chicken bowl': '/images/dishes/grilled-chicken-bowl.jpg',
  'gulab jamun': '/images/desserts.jpg',
  'hyderabadi chicken biryani': '/images/biryani.jpg',
  'idli sambar': '/images/idli-vada.jpg',
  'jeera rice': '/images/dishes/jeera-rice.jpg',
  'kadai paneer': '/images/dishes/kadai-paneer.jpg',
  'kung pao chicken': '/images/dishes/kung-pao-chicken.jpg',
  'lemon rice': '/images/dishes/lemon-rice.jpg',
  'masala dosa': '/images/masala-dosa.jpg',
  'medu vada': '/images/dishes/medu-vada.jpg',
  'millet khichdi': '/images/dishes/millet-khichdi.jpg',
  'mutton biryani': '/images/dishes/mutton-biryani.jpg',
  'mysore masala dosa': '/images/dishes/mysore-masala-dosa.jpg',
  'paneer biryani': '/images/dishes/paneer-biryani.jpg',
  'paneer butter masala': '/images/paneer.jpg',
  'paneer tikka salad': '/images/dishes/paneer-tikka-salad.jpg',
  'pani puri': '/images/street-food.jpg',
  'pav bhaji': '/images/dishes/pav-bhaji.jpg',
  'peanut chikki': '/images/dishes/peanut-chikki.jpg',
  'prawn curry': '/images/seafood.jpg',
  'quinoa salad': '/images/healthy.jpg',
  'rasmalai': '/images/dishes/rasmalai.jpg',
  'rava upma': '/images/dishes/rava-upma.jpg',
  'rogan josh': '/images/dishes/rogan-josh.jpg',
  'schezwan fried rice': '/images/dishes/schezwan-fried-rice.jpg',
  'sprouts chaat': '/images/dishes/sprouts-chaat.jpg',
  'vada pav': '/images/dishes/vada-pav.jpg',
  'veg dum biryani': '/images/dishes/veg-dum-biryani.jpg',
  'veg hakka noodles': '/images/chinese.jpg',
  'veg manchurian': '/images/dishes/veg-manchurian.jpg',
  'veg thali': '/images/dishes/veg-thali.jpg',
  'veg thali (coastal)': '/images/dishes/veg-thali-coastal.jpg',
};

function normalizeBaseDishName(dishName: string): string {
  const cleaned = dishName.trim().toLowerCase();
  if (cleaned.includes('veg thali') && cleaned.includes('coastal')) return 'veg thali (coastal)';
  return cleaned
    .replace(/\s*\((regular|large|small|combo|special|half|full|family)\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getDishPhoto(dishName: string, cuisine = ''): string {
  const base = normalizeBaseDishName(dishName);
  if (EXACT_DISH_PHOTOS[base]) return EXACT_DISH_PHOTOS[base];

  // Fallback substring match ordered from most specific to general
  for (const [key, url] of Object.entries(EXACT_DISH_PHOTOS)) {
    if (base.includes(key)) return url;
  }
  return getCuisinePhoto(cuisine);
}

export function formatEtaRange(minutes: number): string {
  const low = Math.max(15, minutes - 3);
  const high = low + 5;
  return `${low}–${high} min`;
}
