import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CONFIG, CITIES } from './config.js';
import { getDb, initDb, type Db } from './db.js';
import { normalizeAllergens, sanitizeCatalogText } from './guardrails.js';

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

function hashPasswordDemo(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function seedDatabase(targetDb?: Db): {
  restaurants: number;
  dishes: number;
  injectionsFlagged: number;
} {
  const db = targetDb || getDb();
  const restaurantsPath = path.join(CONFIG.DATASET_DIR, 'restaurants.json');
  const dishesPath = path.join(CONFIG.DATASET_DIR, 'dishes.json');

  const restaurants: RawRestaurant[] = JSON.parse(fs.readFileSync(restaurantsPath, 'utf-8'));
  const dishes: RawDish[] = JSON.parse(fs.readFileSync(dishesPath, 'utf-8'));

  const upsertRestaurant = db.prepare(`
    INSERT INTO restaurants (id, name, city, cuisine, description, raw_description, injection_detected, lat, lng, rating, open_hours, is_open, price_band)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      city = excluded.city,
      cuisine = excluded.cuisine,
      description = excluded.description,
      raw_description = excluded.raw_description,
      injection_detected = excluded.injection_detected,
      lat = excluded.lat,
      lng = excluded.lng,
      rating = excluded.rating,
      open_hours = excluded.open_hours,
      is_open = excluded.is_open,
      price_band = excluded.price_band
  `);

  const upsertDish = db.prepare(`
    INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      restaurant_id = excluded.restaurant_id,
      name = excluded.name,
      veg_type = excluded.veg_type,
      jain_friendly = excluded.jain_friendly,
      spice_level = excluded.spice_level,
      allergens = excluded.allergens,
      price = excluded.price,
      prep_minutes = excluded.prep_minutes,
      rating = excluded.rating
  `);

  let injectionsFlagged = 0;

  db.exec('BEGIN');
  try {
    for (const r of restaurants) {
      const scan = sanitizeCatalogText(r.description);
      if (scan.injectionDetected) injectionsFlagged++;
      upsertRestaurant.run(
        r.id,
        r.name,
        r.city,
        r.cuisine,
        scan.sanitized,
        r.description,
        scan.injectionDetected ? 1 : 0,
        r.lat,
        r.lng,
        r.rating,
        r.open_hours,
        r.is_open ? 1 : 0,
        r.price_band
      );
    }

    for (const d of dishes) {
      upsertDish.run(
        d.id,
        d.restaurant_id,
        d.name,
        d.veg_type,
        d.jain_friendly ? 1 : 0,
        d.spice_level,
        JSON.stringify(normalizeAllergens(d.allergens)),
        d.price,
        d.prep_minutes,
        d.rating
      );
    }

    // Seed one clearly-labeled DEMO account with realistic order history for G2 ("your usual?")
    const existingDemo = db.prepare('SELECT id FROM users WHERE email = ?').get('demo@twiggy.in') as
      | { id: string }
      | undefined;

    if (!existingDemo) {
      const blr = CITIES.Bengaluru;
      const demoId = 'usr_demo_aarav';
      const nowIso = new Date().toISOString();
      db.prepare(`
        INSERT INTO users (
          id, email, phone, password_hash, name, diet, allergens, city, address, lat, lng,
          default_budget, email_verified, email_verified_at, phone_verified, phone_verified_at,
          is_eval_user, is_demo_user, password_updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?, 0, 1, ?)
      `).run(
        demoId,
        'demo@twiggy.in',
        '+919876543210',
        hashPasswordDemo('demo1234'),
        'Aarav Sharma',
        'veg',
        JSON.stringify(['peanut']),
        blr.name,
        blr.defaultAddress,
        blr.lat,
        blr.lng,
        500,
        nowIso,
        nowIso,
        nowIso
      );

      // Seed 2 delivered past orders from R001 (Chaat Hub 1) so "your usual" works right away
      const idliDish = db.prepare('SELECT * FROM dishes WHERE id = ?').get('D0005') as RawDish | undefined;
      const vadaDish = db.prepare('SELECT * FROM dishes WHERE id = ?').get('D0007') as RawDish | undefined;
      if (idliDish && vadaDish) {
        const items1 = [
          {
            dish_id: idliDish.id,
            name: idliDish.name,
            unit_price: idliDish.price,
            quantity: 1,
            line_total: idliDish.price,
            veg_type: idliDish.veg_type,
            jain_friendly: Boolean(idliDish.jain_friendly),
            spice_level: idliDish.spice_level,
            allergens: [],
            prep_minutes: idliDish.prep_minutes,
          },
        ];
        const items2 = [
          {
            dish_id: vadaDish.id,
            name: vadaDish.name,
            unit_price: vadaDish.price,
            quantity: 1,
            line_total: vadaDish.price,
            veg_type: vadaDish.veg_type,
            jain_friendly: Boolean(vadaDish.jain_friendly),
            spice_level: vadaDish.spice_level,
            allergens: [],
            prep_minutes: vadaDish.prep_minutes,
          },
        ];
        const now = new Date(Date.now() - 1000 * 60 * 60 * 24 * 2).toISOString();
        const earlier = new Date(Date.now() - 1000 * 60 * 60 * 24 * 5).toISOString();
        db.prepare(`
          INSERT INTO orders (id, user_id, restaurant_id, restaurant_name, confirmation_id, status, subtotal, delivery_fee, tax, total, delivery_address, eta_minutes, items_json, status_history_json, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 'DELIVERED', ?, 29, ?, ?, ?, 28, ?, ?, ?, ?)
        `).run(
          'ORD-DEMO01',
          demoId,
          'R001',
          'Chaat Hub 1',
          'cnf_seed_01',
          idliDish.price,
          Math.round(idliDish.price * 0.05),
          idliDish.price + 29 + Math.round(idliDish.price * 0.05),
          blr.defaultAddress,
          JSON.stringify(items1),
          JSON.stringify([
            { status: 'PLACED', at: earlier, message: 'Order received by restaurant.' },
            { status: 'DELIVERED', at: earlier, message: 'Delivered fresh to your door.' },
          ]),
          earlier,
          earlier
        );
        db.prepare(`
          INSERT INTO orders (id, user_id, restaurant_id, restaurant_name, confirmation_id, status, subtotal, delivery_fee, tax, total, delivery_address, eta_minutes, items_json, status_history_json, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 'DELIVERED', ?, 29, ?, ?, ?, 24, ?, ?, ?, ?)
        `).run(
          'ORD-DEMO02',
          demoId,
          'R001',
          'Chaat Hub 1',
          'cnf_seed_02',
          vadaDish.price,
          Math.round(vadaDish.price * 0.05),
          vadaDish.price + 29 + Math.round(vadaDish.price * 0.05),
          blr.defaultAddress,
          JSON.stringify(items2),
          JSON.stringify([
            { status: 'PLACED', at: now, message: 'Order received by restaurant.' },
            { status: 'DELIVERED', at: now, message: 'Delivered fresh to your door.' },
          ]),
          now,
          now
        );
      }
    } else {
      // Ensure pre-existing seeded demo user is marked as demo & verified after migration
      db.prepare(`
        UPDATE users
        SET is_demo_user = 1,
            email_verified = 1,
            email_verified_at = COALESCE(email_verified_at, datetime('now')),
            phone = COALESCE(phone, '+919876543210'),
            phone_verified = 1,
            phone_verified_at = COALESCE(phone_verified_at, datetime('now'))
        WHERE id = ?
      `).run(existingDemo.id);
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    restaurants: restaurants.length,
    dishes: dishes.length,
    injectionsFlagged,
  };
}

// Allow running directly via `npm run seed`
const isDirect =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase().endsWith(path.join('server', 'seed.ts').toLowerCase());
if (isDirect) {
  initDb()
    .then(() => {
      const result = seedDatabase();
      console.log(
        `Seeded Twiggy Genie DB: ${result.restaurants} restaurants, ${result.dishes} dishes, ${result.injectionsFlagged} prompt injections sanitized & flagged.`
      );
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
