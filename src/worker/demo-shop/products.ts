export interface Product {
  name: string;
  slug: string;
  price: number;
  category: string;
  description: string;
}

export const products: readonly Product[] = [
  {
    name: "Stoneware Mug",
    slug: "stoneware-mug",
    price: 1800,
    category: "Kitchen",
    description: "A speckled mug for your morning tea.",
  },
  {
    name: "Linen Tea Towel",
    slug: "linen-tea-towel",
    price: 1400,
    category: "Kitchen",
    description: "Soft woven linen for everyday drying.",
  },
  {
    name: "Oak Cutting Board",
    slug: "oak-cutting-board",
    price: 4200,
    category: "Kitchen",
    description: "A small board for bread and vegetables.",
  },
  {
    name: "Canvas Tote",
    slug: "canvas-tote",
    price: 2200,
    category: "Travel",
    description: "A roomy cotton bag with long handles.",
  },
  {
    name: "Travel Flask",
    slug: "travel-flask",
    price: 3200,
    category: "Travel",
    description: "An insulated flask for hot or cold drinks.",
  },
  {
    name: "Pocket Notebook",
    slug: "pocket-notebook",
    price: 900,
    category: "Stationery",
    description: "Plain pages for lists and sketches.",
  },
  {
    name: "Cedar Pencils",
    slug: "cedar-pencils",
    price: 700,
    category: "Stationery",
    description: "A set of six soft graphite pencils.",
  },
  {
    name: "Brass Bookmark",
    slug: "brass-bookmark",
    price: 1200,
    category: "Stationery",
    description: "A slim marker for your current chapter.",
  },
  {
    name: "Cotton Throw",
    slug: "cotton-throw",
    price: 5800,
    category: "Home",
    description: "A light blanket for the sofa.",
  },
  {
    name: "Amber Candle",
    slug: "amber-candle",
    price: 2400,
    category: "Home",
    description: "A warm scented candle in a glass jar.",
  },
  {
    name: "Clay Planter",
    slug: "clay-planter",
    price: 2600,
    category: "Garden",
    description: "A terracotta pot for a sunny windowsill.",
  },
  {
    name: "Garden Gloves",
    slug: "garden-gloves",
    price: 1600,
    category: "Garden",
    description: "Cotton gloves for light planting jobs.",
  },
];
