// First-run content: the catalogue from the original website.
// Prices and stock are SAMPLES. The admin dashboard shows a reminder until they are confirmed.
const CATEGORIES = [
  ['men', "Men's Wear", '1617137968427-85924c800a22', ['S', 'M', 'L', 'XL']],
  ['girls', "Girls' Wear", '1621184455862-c163dfb30e0f', ['S', 'M', 'L', 'XL']],
  ['kids-summer', "Kids' Summer", '1471286174890-9c112ffca5b4', ['2-3Y', '4-5Y', '6-7Y', '8-9Y']],
  ['kids-winter', "Kids' Winter", '1476234251651-f353703a034d', ['2-3Y', '4-5Y', '6-7Y', '8-9Y']],
  ['jackets', 'Jackets', '1551028719-00167b16eac5', ['S', 'M', 'L', 'XL']],
];
const JEANS = ['28', '30', '32', '34', '36'];
const PRODUCTS = [
  ['men', 'Formal Shirts', 'Cotton and linen shirts in many colours.', 899, '1602810318383-e386cc2a3ccf'],
  ['men', 'Casual Shirts', 'Checks, solids and printed shirts.', 799, '1596755094514-f87e34085b2c'],
  ['men', "Men's Denim Jeans", 'Slim, regular and stretch fits.', 1199, '1604176354204-9268737828e4', JEANS],
  ['men', 'Jeans & Sweatshirt', 'An everyday casual look.', 1599, '1516826957135-700dedea698c'],
  ['men', 'Premium T-Shirts', 'Soft cotton round-neck tees.', 499, '1622519407650-3df9883f76a5'],
  ['girls', 'Jeans with Graphic Top', 'A trendy casual combo.', 1299, '1503342217505-b0a15ec3261c'],
  ['girls', "Girls' Baggy Jeans", 'High waist with a relaxed, loose fit.', 1099, '1616178193482-4dad15347c26', JEANS],
  ['girls', 'Fashionable Tops', 'Ruffle, off-shoulder and crop tops.', 599, '1609505848912-b7c3b8b4beda'],
  ['girls', 'Jeans & Top Sets', 'Bright colours for every day.', 1399, '1578587018452-892bacefd3f2'],
  ['girls', 'Latest Tops Collection', 'New designs every season.', 699, '1529139574466-a303027c1d8b'],
  ['kids-summer', "Boys' Summer T-Shirts", 'Breathable cotton in bright colours.', 349, '1471286174890-9c112ffca5b4'],
  ['kids-summer', "Girls' Summer Tops", 'Cute prints and polka dots.', 399, '1518831959646-742c3a14ebf7'],
  ['kids-summer', 'Baby Summer Wear', 'Soft and gentle on skin.', 449, '1622290291468-a28f7a7dc6a8', ['0-6M', '6-12M', '12-18M']],
  ['kids-winter', "Kids' Cardigans", 'Warm knitted winter wear.', 699, '1519238263530-99bdd11df2ea'],
  ['kids-winter', 'Sweaters & Hoodies', 'Cosy styles for chilly days.', 799, '1476234251651-f353703a034d'],
  ['kids-winter', "Kids' Denim Jackets", 'Stylish, warm layering.', 999, '1519457431-44ccd64a579b'],
  ['kids-winter', 'Warm Shirts & Jackets', 'Full-sleeve winter sets.', 899, '1514090458221-65bb69cf63e6'],
  ['jackets', 'Leather Jackets', 'Classic biker style.', 2499, '1551028719-00167b16eac5'],
  ['jackets', 'Denim Jackets', 'Timeless blue denim.', 1499, '1611312449408-fcece27cdbb7'],
  ['jackets', 'Bomber Jackets', 'Light and easy to wear.', 1699, '1591047139829-d91aecb6caea'],
  ['jackets', "Women's Jackets", 'Utility and winter jackets.', 1799, '1544022613-e87ca75a784a'],
  ['jackets', "Men's Winter Jackets", 'Stay warm in style.', 1999, '1520975954732-35dd22299614'],
];
const SECTIONS = [
  ['announcement', 'Top message bar'],
  ['hero', 'Main banner'],
  ['categories', 'Shop by category'],
  ['new_arrivals', 'New arrivals'],
  ['season', "Kids' season banners"],
  ['about', 'About the shop'],
  ['contact', 'Shop address and phone numbers'],
  ['wishlist', 'Wishlist'],
  ['support', 'Customer support'],
  ['faq', 'Questions and answers'],
];
const SETTINGS = {
  announcement: 'Order online and collect from our shop in Farrukhnagar',
  alert_email: '',
  sample_data: '1',
};
const img = f => `/images/${f}.jpg`;

// Insert many rows with one statement.
const insert = (run, table, cols, rows) => {
  const one = '(' + cols.map(() => '?').join(', ') + ')';
  return run(`INSERT INTO ${table} (${cols.join(', ')}) VALUES ${rows.map(() => one).join(', ')}`, ...rows.flat());
};

export async function seed({ get, run, tx, newId }) {
  await tx(async () => {
    if (await get("SELECT 1 FROM settings WHERE key = 'seeded'")) return;
    await insert(run, 'site_sections', ['id', 'name', 'position'], SECTIONS.map(([id, name], i) => [id, name, i]));
    await insert(run, 'settings', ['key', 'value'], [...Object.entries(SETTINGS), ['seeded', '1']]);
    await insert(run, 'categories', ['id', 'name', 'position', 'cover'], CATEGORIES.map(([id, name, cover], i) => [id, name, i + 1, img(cover)]));
    const products = [], images = [], variants = [];
    PRODUCTS.forEach(([cat, name, desc, rupees, photo, sizes], n) => {
      const id = newId('p_');
      products.push([id, cat, name, desc, rupees * 100]);
      images.push([newId('i_'), id, img(photo)]);
      (sizes || CATEGORIES.find(c => c[0] === cat)[3]).forEach((size, i) =>
        variants.push([`BG-${String(n + 1).padStart(3, '0')}-${size}`, id, size, 'As shown', i]));
    });
    await insert(run, 'products', ['id', 'category_id', 'name', 'description', 'price'], products);
    await insert(run, 'product_images', ['id', 'product_id', 'path'], images);
    await insert(run, 'variants', ['sku', 'product_id', 'size', 'color', 'position'], variants);
    await insert(run, 'inventory', ['sku', 'stock'], variants.map(v => [v[0], 10]));
  });
}

// Item types for the drop-down menu, matched to the starting catalogue by name.
const TYPES = {
  men: { Shirts: ['Formal Shirts', 'Casual Shirts'], Jeans: ["Men's Denim Jeans"], 'T-Shirts': ['Premium T-Shirts'], Sweatshirts: ['Jeans & Sweatshirt'] },
  girls: { Tops: ['Fashionable Tops', 'Latest Tops Collection'], Jeans: ["Girls' Baggy Jeans"], 'Jeans & Top Sets': ['Jeans with Graphic Top', 'Jeans & Top Sets'] },
  'kids-summer': { 'T-Shirts': ["Boys' Summer T-Shirts"], Tops: ["Girls' Summer Tops"], 'Baby Wear': ['Baby Summer Wear'] },
  'kids-winter': { Cardigans: ["Kids' Cardigans"], 'Sweaters & Hoodies': ['Sweaters & Hoodies'], Jackets: ["Kids' Denim Jackets", 'Warm Shirts & Jackets'] },
  jackets: { 'Leather Jackets': ['Leather Jackets'], 'Denim Jackets': ['Denim Jackets'], 'Bomber Jackets': ['Bomber Jackets'], 'Winter Jackets': ["Women's Jackets", "Men's Winter Jackets"] },
};
export async function seedTypes({ get, run, tx }) {
  await tx(async () => {
    if (await get("SELECT 1 FROM settings WHERE key = 'types_seeded'")) return;
    for (const [cat, types] of Object.entries(TYPES)) {
      if (!await get('SELECT 1 FROM categories WHERE id = ?', cat)) continue;
      const rows = Object.entries(types).map(([name, items], i) => ({ id: cat + '-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, items, i: i + 1 }));
      await insert(run, 'subcategories', ['id', 'category_id', 'name', 'position'], rows.map(r => [r.id, cat, r.name, r.i]));
      for (const r of rows) await run(`UPDATE products SET subcategory_id = ? WHERE category_id = ? AND subcategory_id IS NULL AND name IN (${r.items.map(() => '?').join(', ')})`, r.id, cat, ...r.items);
    }
    await run("INSERT INTO settings (key, value) VALUES ('types_seeded', '1')");
  });
}
