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

export function getDishPhoto(dishName: string, cuisine = ''): string {
  const d = dishName.toLowerCase();
  if (/dosa|uttapam/.test(d)) return '/images/masala-dosa.jpg';
  if (/idli|vada|upma|pongal/.test(d)) return '/images/idli-vada.jpg';
  if (/biryani|pulao/.test(d)) return '/images/biryani.jpg';
  if (/paneer/.test(d)) return '/images/paneer.jpg';
  if (/kathi|roll|wrap|frankie/.test(d)) return '/images/kathi-roll.jpg';
  if (/paratha|dal|rajma|chole|roti|naan/.test(d)) return '/images/paratha-dal.jpg';
  if (/prawn|shrimp|fish|crab|lobster|seafood/.test(d)) return '/images/seafood.jpg';
  if (/noodle|fried rice|manchurian|chilli|hakka|schezwan|momo/.test(d)) return '/images/chinese.jpg';
  if (/pani puri|bhel|chaat|samosa|pav bhaji|vada pav|pakora/.test(d)) return '/images/street-food.jpg';
  if (/gulab|rasmalai|kulfi|halwa|ice cream|cake|brownie|sweet|dessert/.test(d)) return '/images/desserts.jpg';
  if (/salad|bowl|sprout|soup|oats|grill/.test(d)) return '/images/healthy.jpg';
  if (/chicken|mutton|chettinad|butter chicken|tikka|curry/.test(d)) return '/images/north-indian.jpg';
  return getCuisinePhoto(cuisine);
}

export function formatEtaRange(minutes: number): string {
  const low = Math.max(15, minutes - 3);
  const high = low + 5;
  return `${low}–${high} min`;
}
